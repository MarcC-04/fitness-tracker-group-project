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
const entry = { food_id: 1, grams: 150, eaten_at: `${testDate}T12:00:00.000Z` };
const endpoints = [["post", "/api/food-logs"], ["get", "/api/food-logs"], ["get", "/api/food-logs/totals"], ["get", "/api/food-logs/streaks"], ["delete", "/api/food-logs/1"]];
let getUser;
let query;
let foodLookup;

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
        lt: vi.fn().mockResolvedValue({ data: [], error: null }),
        delete: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    };
    foodLookup = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data: { id: entry.food_id }, error: null }),
    };
    supabase.from.mockImplementation((table) => (table === "foods" ? foodLookup : query));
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

describe("GET /api/food-logs/streaks", () => {
    const path = "/api/food-logs/streaks";

    function mockPages(rows, pageSize = 1000) {
        const pages = [];
        supabase.from.mockImplementation(() => {
            let owner;
            let cursor = 0;
            const page = {
                select: vi.fn().mockReturnThis(),
                eq: vi.fn((column, value) => { owner = value; return page; }),
                order: vi.fn().mockReturnThis(),
                gt: vi.fn((column, value) => { cursor = value; return page; }),
                limit: vi.fn().mockReturnThis(),
                then: (resolve) => resolve({
                    data: rows.filter(row => row.user_id === owner && row.id > cursor).slice(0, pageSize),
                    error: null,
                }),
            };
            pages.push(page);
            return page;
        });
        return pages;
    }

    it.each([undefined, "", "Mars/Olympus", "+01:00", ["UTC", "Europe/London"]])(
        "rejects missing or invalid timezone %# before querying", async (timezone) => {
            const response = await authenticated("get", path).query(timezone === undefined ? {} : { timezone });
            expect(response.status).toBe(400);
            expect(response.body).toEqual({ error: "timezone must be a valid IANA time zone." });
            expect(supabase.from).not.toHaveBeenCalled();
        }
    );

    it("returns zero streaks for an empty history", async () => {
        mockPages([]);
        const response = await authenticated("get", path).query({ timezone: "UTC" });
        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body).toEqual({ currentStreak: 0, longestStreak: 0, loggedToday: false });
    });

    it("reads every capped page with the verified owner and ignores a forged user ID", async () => {
        const today = new Date().toISOString().slice(0, 10);
        const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
        const pages = mockPages([
            { id: 1, user_id: userA.id, eaten_at: `${yesterday}T12:00:00Z` },
            { id: 2, user_id: userB.id, eaten_at: `${today}T12:00:00Z` },
            { id: 3, user_id: userA.id, eaten_at: `${yesterday}T13:00:00Z` },
            { id: 4, user_id: userA.id, eaten_at: `${today}T12:00:00Z` },
        ], 1);
        const [first, second] = await Promise.all([
            authenticated("get", path).query({ timezone: "UTC", user_id: userB.id }),
            authenticated("get", path, "token-b").query({ timezone: "UTC", user_id: userA.id }),
        ]);
        expect(first.status).toBe(200);
        expect(first.body).toEqual({ currentStreak: 2, longestStreak: 2, loggedToday: true });
        expect(second.status).toBe(200);
        expect(second.body).toEqual({ currentStreak: 1, longestStreak: 1, loggedToday: true });
        expect(pages).toHaveLength(6);
        for (const page of pages) {
            expect(page.select).toHaveBeenCalledExactlyOnceWith("id, eaten_at");
            expect(page.order).toHaveBeenCalledExactlyOnceWith("id", { ascending: true });
            expect(page.limit).toHaveBeenCalledExactlyOnceWith(1000);
        }
        const ownerPages = owner => pages.filter(page => page.eq.mock.calls[0]?.[1] === owner);
        for (const [owner, cursors] of [[userA.id, [1, 3, 4]], [userB.id, [2]]]) {
            const scopedPages = ownerPages(owner);
            expect(scopedPages).toHaveLength(cursors.length + 1);
            for (const page of scopedPages) expect(page.eq).toHaveBeenCalledExactlyOnceWith("user_id", owner);
            expect(scopedPages.flatMap(page => page.gt.mock.calls)).toEqual(cursors.map(id => ["id", id]));
        }
        expect(supabase.from.mock.calls).toEqual(pages.map(() => ["food_logs"]));
    });

    it.each(["returned", "thrown"])("returns a generic error for a %s database failure after a successful page", async (mode) => {
        mockPages([{ id: 1, user_id: userA.id, eaten_at: "2026-01-01T12:00:00Z" }], 1);
        const firstPage = supabase.from.getMockImplementation();
        supabase.from.mockImplementationOnce(firstPage).mockImplementationOnce(() => {
            if (mode === "thrown") throw new Error("Private diagnostic");
            const page = firstPage();
            page.then = resolve => resolve({ data: null, error: { message: "Private diagnostic" } });
            return page;
        });
        const response = await authenticated("get", path).query({ timezone: "UTC" });
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "Could not access food logs. Please try again later." });
        expect(response.headers["cache-control"]).toBe("no-store");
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
    supabase.from.mockImplementation((table) => table === "foods" ? foodLookup : ({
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

describe("POST /api/food-logs validation", () => {
    it.each([
        ["missing food_id", { ...entry, food_id: undefined }],
        ["string food_id", { ...entry, food_id: "1" }],
        ["zero food_id", { ...entry, food_id: 0 }],
        ["fractional food_id", { ...entry, food_id: 1.5 }],
        ["missing grams", { ...entry, grams: undefined }],
        ["zero grams", { ...entry, grams: 0 }],
        ["negative grams", { ...entry, grams: -10 }],
        ["string grams", { ...entry, grams: "150" }],
        ["excessive grams", { ...entry, grams: 5001 }],
        ["date-only eaten_at", { ...entry, eaten_at: testDate }],
        ["offsetless eaten_at", { ...entry, eaten_at: `${testDate}T12:00:00` }],
        ["impossible eaten_at", { ...entry, eaten_at: "2026-02-30T12:00:00Z" }],
        ["hour 24 eaten_at", { ...entry, eaten_at: `${testDate}T24:00:00Z` }],
        ["bad offset eaten_at", { ...entry, eaten_at: `${testDate}T12:00:00+25:00` }],
        ["array body", [entry]],
    ])("rejects %s with 400 before writing", async (label, body) => {
        const response = await authenticated("post", "/api/food-logs").send(body);
        expect(response.status).toBe(400);
        expect(response.body).toHaveProperty("error");
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("rejects an unknown food_id with 400", async () => {
        foodLookup.maybeSingle.mockResolvedValue({ data: null, error: null });
        const response = await authenticated("post", "/api/food-logs").send(entry);
        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: "food_id does not match an existing food." });
        expect(foodLookup.eq).toHaveBeenCalledWith("id", entry.food_id);
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("normalises an offset eaten_at to UTC", async () => {
        query.select.mockResolvedValue({ data: [{ id: 1 }], error: null });
        const response = await authenticated("post", "/api/food-logs").send({ ...entry, eaten_at: "2026-07-01T23:30:00+01:00" });
        expect(response.status).toBe(201);
        expect(query.insert).toHaveBeenCalledWith({ user_id: userA.id, ...entry, eaten_at: "2026-07-01T22:30:00.000Z" });
    });

    it("defaults eaten_at to now when omitted", async () => {
        query.select.mockResolvedValue({ data: [{ id: 1 }], error: null });
        const before = Date.now();
        const response = await authenticated("post", "/api/food-logs").send({ food_id: 1, grams: 50 });
        expect(response.status).toBe(201);
        const eaten = Date.parse(query.insert.mock.calls[0][0].eaten_at);
        expect(eaten).toBeGreaterThanOrEqual(before);
        expect(eaten).toBeLessThanOrEqual(Date.now());
    });

    it("hides database diagnostics", async () => {
        query.select.mockResolvedValue({ data: null, error: { message: "Private diagnostic" } });
        const response = await authenticated("post", "/api/food-logs").send(entry);
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("Private diagnostic");
    });
});

describe.each(["/api/food-logs", "/api/food-logs/totals"])("GET %s local-day ranges", (path) => {
    const from = "2026-07-01T00:00:00+01:00";
    const to = "2026-07-02T00:00:00+01:00";

    it("filters from inclusive to exclusive, converted to UTC", async () => {
        const response = await authenticated("get", path).query({ from, to });
        expect(response.status).toBe(200);
        expect(query.eq).toHaveBeenCalledExactlyOnceWith("user_id", userA.id);
        expect(query.gte).toHaveBeenCalledWith("eaten_at", "2026-06-30T23:00:00.000Z");
        expect(query.lt).toHaveBeenCalledWith("eaten_at", "2026-07-01T23:00:00.000Z");
        expect(query.lte).not.toHaveBeenCalled();
    });

    it("prefers from/to over date", async () => {
        const response = await authenticated("get", path).query({ from, to, date: testDate });
        expect(response.status).toBe(200);
        expect(query.lt).toHaveBeenCalled();
        expect(query.lte).not.toHaveBeenCalled();
    });

    it.each([
        ["missing to", { from }],
        ["missing from", { to }],
        ["offsetless", { from: "2026-07-01T00:00:00", to }],
        ["reversed", { from: to, to: from }],
        ["empty", { from, to: from }],
        ["over 48 hours", { from, to: "2026-07-03T00:00:01+01:00" }],
        ["invalid date", { date: "2026-02-30" }],
        ["malformed date", { date: "yesterday" }],
    ])("rejects %s with 400", async (label, params) => {
        const response = await authenticated("get", path).query(params);
        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("DELETE /api/food-logs/:logId", () => {
    it("deletes only the verified user's entry", async () => {
        query.maybeSingle.mockResolvedValue({ data: { id: 7 }, error: null });
        const response = await authenticated("delete", `/api/food-logs/7?user_id=${userB.id}`).send({ user_id: userB.id });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ id: 7 });
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).toHaveBeenCalledWith("food_logs");
        expect(query.delete).toHaveBeenCalled();
        expect(query.eq).toHaveBeenCalledWith("id", 7);
        expect(query.eq).toHaveBeenCalledWith("user_id", userA.id);
        expect(query.eq).not.toHaveBeenCalledWith("user_id", userB.id);
    });

    it("accepts UUID ids", async () => {
        const id = "11111111-2222-4333-8444-555555555555";
        query.maybeSingle.mockResolvedValue({ data: { id }, error: null });
        const response = await authenticated("delete", `/api/food-logs/${id}`);
        expect(response.status).toBe(200);
        expect(query.eq).toHaveBeenCalledWith("id", id);
    });

    it("returns 404 for a missing or another user's entry", async () => {
        const response = await authenticated("delete", "/api/food-logs/7");
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Food log entry not found." });
    });

    it.each(["0", "abc", "1.5", "-1", "99999999999999999"])("rejects id %s with 400", async (id) => {
        const response = await authenticated("delete", `/api/food-logs/${id}`);
        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("hides database diagnostics", async () => {
        query.maybeSingle.mockResolvedValue({ data: null, error: { message: "Private diagnostic" } });
        const response = await authenticated("delete", "/api/food-logs/7");
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("Private diagnostic");
    });
});
