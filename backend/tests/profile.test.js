import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/supabase.js";
import app from "../src/app.js";

// Synthetic, in-memory fixtures. No real users or database rows are involved.
const userA = { id: "user-a", email: "a@example.com" };
const bearer = "Bearer test-token";
let getUser;
let query;

beforeEach(() => {
    getUser = vi.fn().mockResolvedValue({ data: { user: userA }, error: null });
    createClient.mockImplementation(() => ({ auth: { getUser } }));

    query = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        upsert: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn(),
        single: vi.fn(),
    };
    supabase.from.mockReturnValue(query);
});

describe("profile routes require a logged-in user", () => {
    it.each([
        ["get", "/api/profile"],
        ["put", "/api/profile"],
    ])("%s %s returns 401 without a bearer token", async (method, path) => {
        const response = await request(app)[method](path).send({ display_name: "Rakib", goal: "Build muscle", level: "Beginner", age: 25 });

        expect(response.status).toBe(401);
        expect(response.headers["www-authenticate"]).toBe("Bearer");
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("GET /api/profile", () => {
    it("returns the verified user's own profile and ignores a user_id parameter", async () => {
        query.maybeSingle.mockResolvedValue({
            data: {
                id: userA.id,
                display_name: "Rakib",
                height_cm: 180,
                weight_kg: 75,
                daily_calorie_goal: 2400,
                weekly_food_budget: 60,
                goal: "Build muscle",
                level: "Intermediate",
                age: 28,
            },
            error: null,
        });

        const response = await request(app)
            .get("/api/profile?user_id=user-b")
            .set("Authorization", bearer);

        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body.profile).toEqual({
            id: userA.id,
            email: userA.email,
            display_name: "Rakib",
            height_cm: 180,
            weight_kg: 75,
            daily_calorie_goal: 2400,
            weekly_food_budget: 60,
            goal: "Build muscle",
            level: "Intermediate",
            age: 28,
        });
        expect(getUser).toHaveBeenCalledWith("test-token");
        expect(supabase.from).toHaveBeenCalledWith("profiles");
        expect(query.eq).toHaveBeenCalledWith("id", userA.id);
        expect(query.select.mock.calls[0][0].split(",").map((name) => name.trim())).toEqual([
            "id", "display_name", "height_cm", "weight_kg", "daily_calorie_goal",
            "weekly_food_budget", "goal", "level", "age",
        ]);
    });

    it("returns empty fields when the user has no profile row yet", async () => {
        query.maybeSingle.mockResolvedValue({ data: null, error: null });

        const response = await request(app).get("/api/profile").set("Authorization", bearer);

        expect(response.status).toBe(200);
        expect(response.body.profile).toMatchObject({
            id: userA.id,
            email: userA.email,
            display_name: null,
            height_cm: null,
            weight_kg: null,
            daily_calorie_goal: null,
            weekly_food_budget: null,
            goal: null,
            level: null,
            age: null,
        });
    });

    it("returns a generic 500 without the database message", async () => {
        query.maybeSingle.mockResolvedValue({
            data: null,
            error: { message: "Sensitive db detail" },
        });

        const response = await request(app).get("/api/profile").set("Authorization", bearer);

        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("Sensitive");
    });
});

describe("PUT /api/profile", () => {
    it("saves allowed fields under the verified user id, ignoring a body id", async () => {
        query.single.mockResolvedValue({
            data: { id: userA.id, display_name: "Rakib", daily_calorie_goal: 2400 },
            error: null,
        });

        const response = await request(app)
            .put("/api/profile")
            .set("Authorization", bearer)
            .send({
                id: "user-b",
                user_id: "user-b",
                display_name: "  Rakib  ",
                daily_calorie_goal: 2400,
            });

        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body.profile).toMatchObject({ id: userA.id, display_name: "Rakib" });
        expect(query.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                id: userA.id,
                display_name: "Rakib",
                daily_calorie_goal: 2400,
            })
        );
        expect(query.upsert.mock.calls[0][0]).not.toHaveProperty("user_id");
    });

    it.each([
        {},
        { unknown_field: "x" },
        { display_name: "" },
        { display_name: 123 },
        { height_cm: "180" },
        { daily_calorie_goal: 2400.5 },
        { weekly_food_budget: -1 },
        [],
    ])("rejects invalid body %# without touching the database", async (body) => {
        const response = await request(app)
            .put("/api/profile")
            .set("Authorization", bearer)
            .send(body);

        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("sanitizes malformed JSON without exposing the parser error", async () => {
        const response = await request(app)
            .put("/api/profile")
            .set("Authorization", bearer)
            .set("Content-Type", "application/json")
            .send('{"display_name":');

        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: "Invalid JSON request body." });
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("US4 fitness profile fields", () => {
    const fitness = { goal: "Lose weight", level: "Beginner", age: 30 };
    const existing = {
        id: userA.id, display_name: "Rakib", height_cm: 180, weight_kg: 75,
        daily_calorie_goal: 2400, weekly_food_budget: 60,
    };

    it("saves all fitness fields alongside the existing fields and retrieves them", async () => {
        const row = { ...existing, ...fitness };
        query.single.mockResolvedValue({ data: row, error: null });
        query.maybeSingle.mockResolvedValue({ data: row, error: null });

        const saved = await request(app).put("/api/profile").set("Authorization", bearer).send(row);
        const loaded = await request(app).get("/api/profile").set("Authorization", bearer);

        expect(saved.status).toBe(200);
        expect(loaded.status).toBe(200);
        expect(saved.body).toEqual({ profile: { ...row, email: userA.email } });
        expect(loaded.body).toEqual(saved.body);
        expect(query.upsert).toHaveBeenCalledWith({ ...row, updated_at: expect.any(String) });
        for (const [columns] of query.select.mock.calls) {
            expect(columns.split(",").map((name) => name.trim())).toEqual(expect.arrayContaining([
                "goal", "level", "age", "display_name", "height_cm", "weight_kg",
                "daily_calorie_goal", "weekly_food_budget",
            ]));
        }
    });

    it("returns null fitness fields for an existing user who has not set them", async () => {
        query.maybeSingle.mockResolvedValue({
            data: { ...existing, goal: null, level: null, age: null }, error: null,
        });
        const response = await request(app).get("/api/profile").set("Authorization", bearer);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            profile: { ...existing, email: userA.email, goal: null, level: null, age: null },
        });
    });

    it("updates an existing profile without sending omitted fields as null", async () => {
        const row = { ...existing, ...fitness, age: 31 };
        query.single.mockResolvedValue({ data: row, error: null });
        const response = await request(app).put("/api/profile").set("Authorization", bearer).send({ age: 31 });
        expect(response.status).toBe(200);
        expect(query.upsert).toHaveBeenCalledWith({
            id: userA.id, age: 31, updated_at: expect.any(String),
        });
        expect(response.body).toEqual({ profile: { ...row, email: userA.email } });
    });

    it("preserves existing fitness fields when updating an older API field", async () => {
        const row = { ...existing, ...fitness, display_name: "Updated name" };
        query.single.mockResolvedValue({ data: row, error: null });
        const response = await request(app).put("/api/profile")
            .set("Authorization", bearer).send({ display_name: " Updated name " });
        expect(response.status).toBe(200);
        expect(query.upsert).toHaveBeenCalledWith({
            id: userA.id, display_name: "Updated name", updated_at: expect.any(String),
        });
        expect(response.body.profile).toEqual({ ...row, email: userA.email });
    });

    it.each([
        { goal: "Lose weight" }, { goal: "Build muscle" }, { goal: "Get fitter" },
        { level: "Beginner" }, { level: "Intermediate" }, { level: "Advanced" },
        { age: 13 }, { age: 100 },
    ])("accepts supported values %j", async (body) => {
        query.single.mockResolvedValue({ data: { id: userA.id, ...body }, error: null });
        const response = await request(app).put("/api/profile").set("Authorization", bearer).send(body);
        expect(response.status).toBe(200);
        expect(response.body.profile).toMatchObject(body);
        expect(query.upsert).toHaveBeenCalledWith({
            id: userA.id, ...body, updated_at: expect.any(String),
        });
    });

    it.each([
        ...["", "lose weight", "Run marathon", " Build muscle ", 1, null, true, {}, []].map((goal) => ({ goal })),
        ...["", "beginner", "Elite", " Beginner ", 1, null, true, {}, []].map((level) => ({ level })),
        ...[12, 101, 30.5, "30", "", null, true, {}, []].map((age) => ({ age })),
    ])("rejects invalid new fields %j with a clear JSON error", async (body) => {
        const response = await request(app).put("/api/profile")
            .set("Authorization", bearer).send({ display_name: "Valid name", ...body });
        expect(response.status).toBe(400);
        expect(response.headers["content-type"]).toMatch(/json/);
        expect(response.body.error).toContain(Object.keys(body)[0]);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each([
        ["get", "bad_jwt"], ["put", "bad_jwt"],
        ["get", "session_expired"], ["put", "session_expired"],
    ])("%s rejects %s tokens before accessing profiles", async (method, code) => {
        getUser.mockResolvedValue({ data: { user: null }, error: { code } });
        const response = await request(app)[method]("/api/profile")
            .set("Authorization", bearer).send(fitness);
        expect(response.status).toBe(401);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("keeps concurrent users' fitness reads and writes scoped to their verified identity", async () => {
        const userB = { id: "user-b", email: "b@example.com" };
        const reads = [], writes = [];
        getUser.mockImplementation(async (token) => ({
            data: { user: token === "token-a" ? userA : userB }, error: null,
        }));
        supabase.from.mockImplementation(() => {
            let userId, update;
            return {
                select() { return this; },
                eq(column, value) { expect(column).toBe("id"); userId = value; return this; },
                upsert(value) { update = value; writes.push(value); return this; },
                async single() { return { data: update, error: null }; },
                async maybeSingle() {
                    reads.push(userId);
                    return { data: { id: userId, ...fitness }, error: null };
                },
            };
        });
        const responses = await Promise.all([
            request(app).get("/api/profile?user_id=user-b").set("Authorization", "Bearer token-a"),
            request(app).get("/api/profile?user_id=user-a").set("Authorization", "Bearer token-b"),
            request(app).put("/api/profile").set("Authorization", "Bearer token-a")
                .send({ ...fitness, id: userB.id, user_id: userB.id, email: userB.email }),
            request(app).put("/api/profile").set("Authorization", "Bearer token-b")
                .send({ ...fitness, id: userA.id, user_id: userA.id, email: userA.email }),
        ]);
        expect(responses.map((response) => response.status)).toEqual([200, 200, 200, 200]);
        expect(responses.map((response) => response.body.profile.id)).toEqual([userA.id, userB.id, userA.id, userB.id]);
        expect(responses.map((response) => response.body.profile.email)).toEqual([userA.email, userB.email, userA.email, userB.email]);
        expect(reads.sort()).toEqual([userA.id, userB.id]);
        expect(writes).toHaveLength(2);
        for (const user of [userA, userB]) {
            expect(writes).toContainEqual({ id: user.id, ...fitness, updated_at: expect.any(String) });
        }
    });
});

describe("Profile database failures remain JSON", () => {
    it.each([
        ["get", "error"], ["get", "reject"], ["get", "throw"],
        ["put", "error"], ["put", "reject"], ["put", "throw"],
    ])("%s handles database %s without leaking diagnostics", async (method, failure) => {
        if (failure === "throw") {
            supabase.from.mockImplementation(() => { throw new Error("Sensitive database detail"); });
        } else {
            const terminal = method === "get" ? query.maybeSingle : query.single;
            if (failure === "reject") terminal.mockRejectedValue(new Error("Sensitive database detail"));
            else terminal.mockResolvedValue({ data: null, error: { message: "Sensitive database detail" } });
        }
        const response = await request(app)[method]("/api/profile")
            .set("Authorization", bearer).send({ goal: "Get fitter", level: "Advanced", age: 25 });
        expect(response.status).toBe(500);
        expect(response.headers["content-type"]).toMatch(/json/);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body).toEqual({ error: "Could not access the profile. Please try again later." });
    });
});
