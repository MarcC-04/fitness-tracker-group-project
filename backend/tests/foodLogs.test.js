import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

// Synthetic fixtures only. No real accounts or database rows are used.
const userA = { id: "00000000-0000-0000-0000-000000000099", email: "a@example.com" };
const userB = { id: "00000000-0000-0000-0000-000000000098", email: "b@example.com" };
const testDate = "2026-01-01";
const food = { calories: 200, protein: 20, carbs: 10, fat: 5 };
const entry = { food_id: "test-food", grams: 150, eaten_at: `${testDate}T12:00:00Z` };
const endpoints = [["post", "/api/food-logs"], ["get", "/api/food-logs"], ["get", "/api/food-logs/totals"]];
let getUser;
let query;

function authenticated(method, path, token = "token-a") {
    return request(app)[method](path).set("Authorization", `Bearer ${token}`);
}

beforeEach(() => {
    getUser = vi.fn().mockImplementation(async (token) => {
        if (!["token-a", "token-b"].includes(token)) {
            return { data: { user: null }, error: { code: "bad_jwt" } };
        }
        return { data: { user: token === "token-a" ? userA : userB }, error: null };
    });
    createClient.mockImplementation(() => ({ auth: { getUser } }));
    query = {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        lte: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(query);
});

describe.each(endpoints)("%s %s authentication", (method, path) => {
    it.each([undefined, "Basic fixture", "Bearer", "Bearer one two"])(
        "rejects missing or malformed credentials %# before accessing the database", async (authorization) => {
            const pending = request(app)[method](path).query({ user_id: userB.id, date: testDate }).send({ ...entry, user_id: userB.id });
            if (authorization !== undefined) pending.set("Authorization", authorization);
            const response = await pending;
            expect(response.status).toBe(401);
            expect(response.headers["www-authenticate"]).toBe("Bearer");
            expect(response.headers["cache-control"]).toBe("no-store");
            expect(getUser).not.toHaveBeenCalled();
            expect(supabase.from).not.toHaveBeenCalled();
        }
    );

    it.each(["bad_jwt", "session_expired"])("rejects token error %s before accessing the database", async (code) => {
        getUser.mockResolvedValue({ data: { user: null }, error: { code } });
        const response = await authenticated(method, path).query({ date: testDate }).send(entry);
        expect(response.status).toBe(401);
        expect(response.headers["www-authenticate"]).toBe("Bearer");
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("rejects a verification response without a user", async () => {
        getUser.mockResolvedValue({ data: { user: null }, error: null });
        const response = await authenticated(method, path).query({ date: testDate }).send(entry);
        expect(response.status).toBe(401);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each(["returned", "thrown"])("sanitizes %s authentication-service failures", async (mode) => {
        if (mode === "returned") getUser.mockResolvedValue({ data: null, error: { status: 503, message: "Private diagnostic" } });
        else getUser.mockRejectedValue(new Error("Private diagnostic"));
        const response = await authenticated(method, path).query({ date: testDate }).send(entry);
        expect(response.status).toBe(503);
        expect(response.body).toEqual({ error: "Authentication service unavailable. Please try again later." });
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("preserves authentication rate limits", async () => {
        getUser.mockResolvedValue({ data: null, error: { status: 429 } });
        const response = await authenticated(method, path).query({ date: testDate }).send(entry);
        expect(response.status).toBe(429);
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("POST /api/food-logs", () => {
    it("creates an entry for the verified user without requiring a body user_id", async () => {
        const saved = { id: "test-log", user_id: userA.id, ...entry };
        query.select.mockResolvedValue({ data: [saved], error: null });
        const response = await authenticated("post", "/api/food-logs").send(entry);
        expect(response.status).toBe(201);
        expect(response.body).toEqual(saved);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(getUser).toHaveBeenCalledExactlyOnceWith("token-a");
        expect(supabase.from).toHaveBeenCalledWith("food_logs");
        expect(query.insert).toHaveBeenCalledExactlyOnceWith({ user_id: userA.id, ...entry });
    });

    it("ignores forged ownership in both the body and query", async () => {
        query.select.mockResolvedValue({ data: [{ id: "test-log", user_id: userA.id, ...entry }], error: null });
        const response = await authenticated("post", `/api/food-logs?user_id=${userB.id}`)
            .send({ ...entry, user_id: userB.id, id: "forged-log" });
        expect(response.status).toBe(201);
        expect(response.body.user_id).toBe(userA.id);
        expect(query.insert).toHaveBeenCalledExactlyOnceWith({ user_id: userA.id, ...entry });
    });

    it("preserves the database-error status and JSON envelope", async () => {
        query.select.mockResolvedValue({ data: null, error: { message: "Insert failed" } });
        const response = await authenticated("post", "/api/food-logs").send(entry);
        expect(response.status).toBe(500);
        expect(response.body).toHaveProperty("error");
    });
});

describe.each([
    ["/api/food-logs", "*, foods(*)"],
    ["/api/food-logs/totals", "grams, foods(calories, protein, carbs, fat)"],
])("GET %s ownership and date filtering", (path, columns) => {
    it("uses verified identity and the existing UTC day boundaries without a user_id parameter", async () => {
        const response = await authenticated("get", path).query({ date: testDate });
        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).toHaveBeenCalledWith("food_logs");
        expect(query.select).toHaveBeenCalledWith(columns);
        expect(query.eq).toHaveBeenCalledExactlyOnceWith("user_id", userA.id);
        expect(query.gte).toHaveBeenCalledWith("eaten_at", `${testDate}T00:00:00Z`);
        expect(query.lte).toHaveBeenCalledWith("eaten_at", `${testDate}T23:59:59.999Z`);
    });

    it("ignores another user's ID in query parameters and a GET body", async () => {
        const response = await authenticated("get", path)
            .query({ user_id: userB.id, date: testDate }).send({ user_id: userB.id });
        expect(response.status).toBe(200);
        expect(query.eq).toHaveBeenCalledExactlyOnceWith("user_id", userA.id);
    });

    it("returns 400 when date is absent, even if user_id is supplied", async () => {
        const response = await authenticated("get", path).query({ user_id: userB.id });
        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: "date is required" });
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("preserves the database-error status and JSON envelope", async () => {
        query.lte.mockResolvedValue({ data: null, error: { message: "Select failed" } });
        const response = await authenticated("get", path).query({ date: testDate });
        expect(response.status).toBe(500);
        expect(response.body).toHaveProperty("error");
    });
});

describe("food-log response behaviour", () => {
    it("returns the existing entry-array format with joined food details", async () => {
        const saved = { id: "test-log", user_id: userA.id, ...entry, foods: { name: "Test food", ...food } };
        query.lte.mockResolvedValue({ data: [saved], error: null });
        const response = await authenticated("get", "/api/food-logs").query({ date: testDate });
        expect(response.status).toBe(200);
        expect(response.body).toEqual([saved]);
    });

    it("returns an empty array when the user has no entries", async () => {
        const response = await authenticated("get", "/api/food-logs").query({ date: testDate });
        expect(response.status).toBe(200);
        expect(response.body).toEqual([]);
    });

    it("preserves per-100g scaling, addition and rounding to one decimal", async () => {
        query.lte.mockResolvedValue({ data: [{ grams: 150, foods: food }, { grams: 33.3, foods: food }], error: null });
        const response = await authenticated("get", "/api/food-logs/totals").query({ date: testDate });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ calories: 366.6, protein: 36.7, carbs: 18.3, fat: 9.2 });
    });

    it("returns zero totals when the user has no entries", async () => {
        const response = await authenticated("get", "/api/food-logs/totals").query({ date: testDate });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ calories: 0, protein: 0, carbs: 0, fat: 0 });
    });

    it("allows Expo Web preflight with bearer-token headers", async () => {
        const response = await request(app).options("/api/food-logs")
            .set("Origin", "http://localhost:8081")
            .set("Access-Control-Request-Method", "POST")
            .set("Access-Control-Request-Headers", "content-type,authorization");
        expect(response.status).toBe(204);
        expect(response.headers["access-control-allow-origin"]).toBe("http://localhost:8081");
        expect(response.headers["access-control-allow-headers"]).toBe("content-type,authorization");
        expect(getUser).not.toHaveBeenCalled();
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

it("isolates concurrent users' creates, reads and totals despite forged IDs", async () => {
    // A separate builder per request models database filtering, rather than
    // returning a canned user-specific response regardless of the query.
    const rows = [];
    getUser.mockImplementation(async (token) => {
        await new Promise((resolve) => setImmediate(resolve));
        return { data: { user: token === "token-a" ? userA : userB }, error: null };
    });
    supabase.from.mockImplementation(() => ({
        pending: null, owner: null, start: null,
        insert(payload) { this.pending = payload; return this; },
        select() {
            if (!this.pending) return this;
            const saved = { id: `log-${rows.length}`, ...this.pending, foods: food };
            rows.push(saved);
            return Promise.resolve({ data: [saved], error: null });
        },
        eq(column, value) { expect(column).toBe("user_id"); this.owner = value; return this; },
        gte(column, value) { expect(column).toBe("eaten_at"); this.start = value; return this; },
        lte(column, value) {
            expect(column).toBe("eaten_at");
            return Promise.resolve({ data: rows.filter((row) => row.user_id === this.owner && row.eaten_at >= this.start && row.eaten_at <= value), error: null });
        },
    }));
    const [createdA, createdB] = await Promise.all([
        authenticated("post", "/api/food-logs", "token-a").send({ ...entry, user_id: userB.id }),
        authenticated("post", "/api/food-logs", "token-b").send({ ...entry, grams: 250, user_id: userA.id }),
    ]);
    expect(createdA.status).toBe(201);
    expect(createdB.status).toBe(201);
    expect(createdA.body.user_id).toBe(userA.id);
    expect(createdB.body.user_id).toBe(userB.id);
    const [logsA, logsB, totalsA, totalsB] = await Promise.all([
        authenticated("get", "/api/food-logs", "token-a").query({ date: testDate, user_id: userB.id }),
        authenticated("get", "/api/food-logs", "token-b").query({ date: testDate, user_id: userA.id }),
        authenticated("get", "/api/food-logs/totals", "token-a").query({ date: testDate, user_id: userB.id }),
        authenticated("get", "/api/food-logs/totals", "token-b").query({ date: testDate, user_id: userA.id }),
    ]);
    for (const response of [logsA, logsB, totalsA, totalsB]) expect(response.status).toBe(200);
    expect(logsA.body).toEqual([createdA.body]);
    expect(logsB.body).toEqual([createdB.body]);
    expect(totalsA.body).toEqual({ calories: 300, protein: 30, carbs: 15, fat: 7.5 });
    expect(totalsB.body).toEqual({ calories: 500, protein: 50, carbs: 25, fat: 12.5 });
});
