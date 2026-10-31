import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/supabase.js";
import app from "../src/app.js";

// All credentials and sessions below are synthetic, in-memory fixtures.
const userA = { id: "user-a", email: "a@example.com", app_metadata: { private: true } };
const userB = { id: "user-b", email: "b@example.com" };
const credentials = { email: userA.email, password: "test-only-password" };
const sessionFor = (id) => ({
    access_token: "test-access-" + id,
    refresh_token: "test-refresh-" + id,
    token_type: "bearer",
    expires_in: 3600,
    expires_at: 2000000000,
});
const serviceMessage = "Authentication service unavailable. Please try again later.";
const tokenMessage = "Invalid or expired bearer token.";
let signInWithPassword;
let getUser;
let signOut;
let logSpies;

beforeEach(() => {
    signInWithPassword = vi.fn().mockResolvedValue({
        data: { user: userA, session: sessionFor(userA.id) }, error: null,
    });
    getUser = vi.fn().mockResolvedValue({ data: { user: userA }, error: null });
    signOut = vi.fn().mockResolvedValue({ error: null });
    createClient.mockImplementation(() => ({
        auth: { signInWithPassword, getUser, admin: { signOut } },
    }));
    logSpies = ["log", "warn", "error"].map((method) => vi.spyOn(console, method).mockImplementation(() => {}));
});

afterEach(() => {
    try {
        // Neither provider diagnostics nor request credentials should be logged.
        for (const spy of logSpies) expect(spy).not.toHaveBeenCalled();
        expect(supabase.from).not.toHaveBeenCalled();
    } finally {
        for (const spy of logSpies) spy.mockRestore();
    }
});

describe("POST /api/auth/login", () => {
    it("returns only the frontend user and session fields, without cacheable tokens", async () => {
        const session = sessionFor(userA.id);
        signInWithPassword.mockResolvedValue({
            data: { user: userA, session: { ...session, provider_token: "unused-fixture" } },
            error: null,
        });
        const response = await request(app).post("/api/auth/login").send(credentials);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ user: { id: userA.id, email: userA.email }, session });
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(signInWithPassword).toHaveBeenCalledWith(credentials);
        expect(createClient).toHaveBeenCalledTimes(1);
        expect(createClient.mock.calls[0][1]).toBe("test-publishable-key");
        expect(signOut).not.toHaveBeenCalled();
    });

    it.each([
        {},
        { email: userA.email },
        { password: credentials.password },
        { email: "", password: credentials.password },
        { email: "   ", password: credentials.password },
        { email: "not-an-email", password: credentials.password },
        { email: 123, password: credentials.password },
        { email: userA.email, password: "" },
        { email: userA.email, password: 123 },
        [],
    ])("rejects invalid input %# before contacting Supabase", async (body) => {
        const response = await request(app).post("/api/auth/login").send(body);
        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: "A valid email and a non-empty password are required." });
        expect(createClient).not.toHaveBeenCalled();
    });

    it("rejects an absent request body", async () => {
        const response = await request(app).post("/api/auth/login");
        expect(response.status).toBe(400);
        expect(createClient).not.toHaveBeenCalled();
    });

    it("trims email whitespace without changing the password", async () => {
        const password = " test-only-password ";
        const response = await request(app).post("/api/auth/login").send({
            email: " " + userA.email + " ", password,
        });
        expect(response.status).toBe(200);
        expect(signInWithPassword).toHaveBeenCalledWith({ email: userA.email, password });
    });

    it("returns JSON for malformed JSON without exposing the parser error", async () => {
        const response = await request(app).post("/api/auth/login")
            .set("Content-Type", "application/json").send('{"password":"test-only-password",');
        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: "Invalid JSON request body." });
        expect(createClient).not.toHaveBeenCalled();
    });

    it.each(["invalid_credentials", "email_not_confirmed", "user_banned"])(
        "returns a generic 401 for %s", async (code) => {
            signInWithPassword.mockResolvedValue({
                data: { user: null, session: null },
                error: { status: 400, code, message: "Sensitive provider diagnostic" },
            });
            const response = await request(app).post("/api/auth/login").send(credentials);
            expect(response.status).toBe(401);
            expect(response.body).toEqual({ error: "Invalid email or password." });
        }
    );

    it.each(["returned", "thrown"])("sanitizes %s provider failures", async (mode) => {
        if (mode === "returned") {
            signInWithPassword.mockResolvedValue({ data: null, error: { status: 500, message: "Sensitive provider diagnostic" } });
        } else {
            signInWithPassword.mockRejectedValue(new Error("Sensitive provider diagnostic"));
        }
        const response = await request(app).post("/api/auth/login").send(credentials);
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: serviceMessage });
    });

    it("preserves provider rate limiting without exposing its diagnostic", async () => {
        signInWithPassword.mockResolvedValue({ data: null, error: { status: 429, message: "Sensitive provider diagnostic" } });
        const response = await request(app).post("/api/auth/login").send(credentials);
        expect(response.status).toBe(429);
        expect(response.body).toEqual({ error: "Too many authentication requests. Please try again later." });
    });

    it.each([
        { user: userA, session: null },
        { user: null, session: sessionFor(userA.id) },
        { user: userA, session: { access_token: "incomplete-fixture" } },
    ])("does not report an incomplete provider response as a successful login %#", async (data) => {
        signInWithPassword.mockResolvedValue({ data, error: null });
        const response = await request(app).post("/api/auth/login").send(credentials);
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: serviceMessage });
    });
});

describe.each([
    ["get", "/api/auth/me"],
    ["post", "/api/auth/logout"],
])("%s %s token verification", (method, path) => {
    it.each([undefined, "Basic fixture", "Bearer", "Bearer one two"])(
        "rejects a missing or malformed Authorization header %#", async (authorization) => {
            const pending = request(app)[method](path);
            if (authorization !== undefined) pending.set("Authorization", authorization);
            const response = await pending;
            expect(response.status).toBe(401);
            expect(response.headers["www-authenticate"]).toBe("Bearer");
            expect(createClient).not.toHaveBeenCalled();
            expect(signOut).not.toHaveBeenCalled();
        }
    );

    it.each(["bad_jwt", "session_expired", "session_not_found"])(
        "rejects Supabase token error %s before reaching the endpoint", async (code) => {
            getUser.mockResolvedValue({ data: { user: null }, error: { status: 403, code, message: "Sensitive provider diagnostic" } });
            const response = await request(app)[method](path).set("Authorization", "Bearer invalid-fixture");
            expect(response.status).toBe(401);
            expect(response.body).toEqual({ error: tokenMessage });
            expect(signOut).not.toHaveBeenCalled();
        }
    );

    it("rejects a verification result without a user", async () => {
        getUser.mockResolvedValue({ data: { user: null }, error: null });
        const response = await request(app)[method](path).set("Authorization", "Bearer invalid-fixture");
        expect(response.status).toBe(401);
        expect(signOut).not.toHaveBeenCalled();
    });

    it.each(["returned", "thrown"])("sanitizes %s verification provider failures", async (mode) => {
        if (mode === "returned") {
            getUser.mockResolvedValue({ data: null, error: { status: 503, message: "Sensitive provider diagnostic" } });
        } else {
            getUser.mockRejectedValue(new Error("Sensitive provider diagnostic"));
        }
        const response = await request(app)[method](path).set("Authorization", "Bearer test-access-user-a");
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: serviceMessage });
        expect(signOut).not.toHaveBeenCalled();
    });

    it("returns 429 when verification is rate limited", async () => {
        getUser.mockResolvedValue({ data: null, error: { status: 429 } });
        const response = await request(app)[method](path).set("Authorization", "Bearer test-access-user-a");
        expect(response.status).toBe(429);
        expect(signOut).not.toHaveBeenCalled();
    });
});

describe("GET /api/auth/me", () => {
    it("uses the supplied token and returns only verified user fields", async () => {
        const response = await request(app).get("/api/auth/me?user_id=user-b")
            .set("Authorization", "bEaReR test-access-user-a");
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ user: { id: userA.id, email: userA.email } });
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(getUser).toHaveBeenCalledWith("test-access-user-a");
        expect(createClient.mock.calls[0][1]).toBe("test-publishable-key");
    });
});

describe("POST /api/auth/logout", () => {
    it("verifies the bearer token and revokes only that session", async () => {
        const response = await request(app).post("/api/auth/logout")
            .set("Authorization", "Bearer test-access-user-a")
            .send({ user_id: userB.id, scope: "global" });
        expect(response.status).toBe(204);
        expect(response.text).toBe("");
        expect(getUser).toHaveBeenCalledWith("test-access-user-a");
        expect(signOut).toHaveBeenCalledExactlyOnceWith("test-access-user-a", "local");
        expect(createClient.mock.calls.map((call) => call[1])).toEqual(["test-publishable-key", "test-secret-key"]);
        expect(signInWithPassword).not.toHaveBeenCalled();
    });

    it.each(["returned", "thrown"])("sanitizes %s logout provider failures", async (mode) => {
        if (mode === "returned") {
            signOut.mockResolvedValue({ error: { status: 500, message: "Sensitive provider diagnostic" } });
        } else {
            signOut.mockRejectedValue(new Error("Sensitive provider diagnostic"));
        }
        const response = await request(app).post("/api/auth/logout").set("Authorization", "Bearer test-access-user-a");
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: serviceMessage });
    });

    it("returns 401 if the session expires between verification and logout", async () => {
        signOut.mockResolvedValue({ error: { status: 403, code: "session_expired" } });
        const response = await request(app).post("/api/auth/logout").set("Authorization", "Bearer test-access-user-a");
        expect(response.status).toBe(401);
        expect(response.body).toEqual({ error: tokenMessage });
    });
});

describe("user isolation and browser integration", () => {
    it("keeps concurrent logins isolated even when the SDK stores an in-memory session", async () => {
        createClient.mockImplementation(() => {
            let signedInUser;
            return { auth: {
                signInWithPassword: async ({ email }) => {
                    signedInUser = email === userA.email ? userA : userB;
                    await new Promise((resolve) => setImmediate(resolve));
                    return { data: { user: signedInUser, session: sessionFor(signedInUser.id) }, error: null };
                },
            } };
        });
        const [first, second] = await Promise.all([
            request(app).post("/api/auth/login").send(credentials),
            request(app).post("/api/auth/login").send({ email: userB.email, password: "other-test-password" }),
        ]);
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(first.body.user.id).toBe(userA.id);
        expect(second.body.user.id).toBe(userB.id);
        expect(first.body.session).toEqual(sessionFor(userA.id));
        expect(second.body.session).toEqual(sessionFor(userB.id));
        expect(createClient).toHaveBeenCalledTimes(2);
    });

    it("keeps concurrent verified users separate and logs out only the supplied user's session", async () => {
        getUser.mockImplementation(async (token) => {
            await new Promise((resolve) => setImmediate(resolve));
            return { data: { user: token === "test-access-user-a" ? userA : userB }, error: null };
        });
        const [first, second] = await Promise.all([
            request(app).get("/api/auth/me").set("Authorization", "Bearer test-access-user-a"),
            request(app).get("/api/auth/me").set("Authorization", "Bearer test-access-user-b"),
        ]);
        expect(first.status).toBe(200);
        expect(second.status).toBe(200);
        expect(first.body.user.id).toBe(userA.id);
        expect(second.body.user.id).toBe(userB.id);

        const logout = await request(app).post("/api/auth/logout").set("Authorization", "Bearer test-access-user-a");
        expect(logout.status).toBe(204);
        expect(signOut).toHaveBeenCalledExactlyOnceWith("test-access-user-a", "local");
        const otherUser = await request(app).get("/api/auth/me").set("Authorization", "Bearer test-access-user-b");
        expect(otherUser.status).toBe(200);
        expect(otherUser.body.user.id).toBe(userB.id);
    });

    it("allows Expo Web preflight with JSON and bearer-token headers", async () => {
        const response = await request(app).options("/api/auth/logout")
            .set("Origin", "http://localhost:8081")
            .set("Access-Control-Request-Method", "POST")
            .set("Access-Control-Request-Headers", "content-type,authorization");
        expect(response.status).toBe(204);
        expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:8081");
        expect(response.headers["access-control-allow-headers"]).toBe("content-type,authorization");
        expect(createClient).not.toHaveBeenCalled();
    });
});
