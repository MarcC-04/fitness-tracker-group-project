import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/supabase.js";
import app from "../src/app.js";

const userA = { id: "00000000-0000-0000-0000-000000000001" };
const userB = { id: "00000000-0000-0000-0000-000000000002" };
const idA = "10000000-0000-0000-0000-000000000001";
const idB = "10000000-0000-0000-0000-000000000002";
const base = "/api/food-purchases";
const valid = { description: "Weekly groceries", amount_cents: 1234, purchased_on: "2026-11-20" };
const endpoints = [["get", base], ["get", `${base}/weekly`], ["post", base], ["patch", `${base}/${idA}`], ["delete", `${base}/${idA}`]];
let rows, profiles, queries, getUser, nextId, pageCap, failure;

function auth(method, path = base, token = "token-a") {
    return request(app)[method](path).set("Authorization", `Bearer ${token}`);
}

function seed(id, user_id, changes = {}) {
    const row = { id, user_id, ...valid, ...changes };
    rows.push(row);
    return row;
}

// Stateful PostgREST-like builder: real route filters determine which rows can
// be read or changed. Each request owns a builder, as with the actual SDK.
function builder(table) {
    const query = {
        table, operation: "read", filters: [], orders: [], bounds: null, columns: null, payload: null,
        select(columns) { this.columns = columns; return this; },
        insert(payload) { this.operation = "insert"; this.payload = payload; return this; },
        update(payload) { this.operation = "update"; this.payload = payload; return this; },
        delete() { this.operation = "delete"; return this; },
        eq(column, value) { this.filters.push(["eq", column, value]); return this; },
        gte(column, value) { this.filters.push(["gte", column, value]); return this; },
        lte(column, value) { this.filters.push(["lte", column, value]); return this; },
        order(column, options) { this.orders.push([column, options]); return this; },
        range(start, end) { this.bounds = [start, end]; return this; },
        matches(row) {
            return this.filters.every(([op, column, value]) => op === "eq" ? row[column] === value : op === "gte" ? row[column] >= value : row[column] <= value);
        },
        async execute(single = false) {
            if (failure && failure.matches(this)) {
                if (failure.mode === "reject") throw new Error("Private database diagnostic");
                return { data: null, error: { message: "Private database diagnostic" } };
            }
            expect(["profiles", "food_purchases"]).toContain(table);
            if (table === "profiles") {
                const data = profiles.filter((row) => this.matches(row));
                return { data: data[0] ?? null, error: null };
            }
            let selected;
            if (this.operation === "insert") {
                const row = { id: `20000000-0000-0000-0000-${String(nextId++).padStart(12, "0")}`, ...this.payload };
                rows.push(row);
                selected = [row];
            } else {
                selected = rows.filter((row) => this.matches(row));
                if (this.operation === "update") selected.forEach((row) => Object.assign(row, this.payload));
                if (this.operation === "delete") rows = rows.filter((row) => !selected.includes(row));
            }
            selected = [...selected].sort((a, b) => {
                for (const [column, { ascending }] of this.orders) {
                    if (a[column] !== b[column]) return (a[column] < b[column] ? -1 : 1) * (ascending ? 1 : -1);
                }
                return 0;
            });
            if (this.bounds) selected = selected.slice(this.bounds[0], Math.min(this.bounds[1] + 1, this.bounds[0] + pageCap));
            const data = selected.map((row) => Object.fromEntries(this.columns.split(",").map((column) => column.trim()).map((column) => [column, row[column]])));
            return { data: single ? data[0] ?? null : data, error: null };
        },
        single() { return this.execute(true); },
        maybeSingle() { return this.execute(true); },
        then(resolve, reject) { return this.execute().then(resolve, reject); },
    };
    queries.push(query);
    return query;
}

beforeEach(() => {
    rows = [];
    profiles = [{ id: userA.id, weekly_food_budget: 60 }, { id: userB.id, weekly_food_budget: 20 }];
    queries = [];
    nextId = 1;
    pageCap = 1000;
    failure = null;
    getUser = vi.fn(async (token) => ["token-a", "token-b"].includes(token)
        ? { data: { user: token === "token-a" ? userA : userB }, error: null }
        : { data: { user: null }, error: { code: "bad_jwt" } });
    createClient.mockReturnValue({ auth: { getUser } });
    supabase.from.mockImplementation(builder);
});
afterEach(() => vi.useRealTimers());

describe.each(endpoints)("%s %s authentication", (method, path) => {
    it.each([undefined, "Basic invalid", "Bearer", "Bearer one two", "Bearer invalid-token"])("rejects invalid credentials %# before database access", async (authorization) => {
        const pending = request(app)[method](path).send(valid);
        if (authorization) pending.set("Authorization", authorization);
        const response = await pending;
        expect(response.status).toBe(401);
        expect(response.headers["www-authenticate"]).toBe("Bearer");
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body.error).toEqual(expect.any(String));
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("preserves expired-token rejection", async () => {
        getUser.mockResolvedValue({ data: null, error: { code: "session_expired" } });
        const response = await auth(method, path).send(valid);
        expect(response.status).toBe(401);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each([429, 503])("preserves authentication service status %s", async (status) => {
        getUser.mockResolvedValue({ data: null, error: { status, message: "Private diagnostic" } });
        const response = await auth(method, path).send(valid);
        expect(response.status).toBe(status);
        expect(response.body.error).not.toContain("Private");
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("purchase CRUD", () => {
    it("creates a trimmed purchase using only verified ownership and supported fields", async () => {
        const response = await auth("post", `${base}?user_id=${userB.id}`).send({
            ...valid, description: "  Weekly groceries  ", user_id: userB.id, id: idB, food_id: "not-needed", created_at: "forged",
        });
        expect(response.status).toBe(201);
        expect(response.body).toEqual({ purchase: { id: rows[0].id, ...valid } });
        expect(rows).toEqual([{ id: rows[0].id, user_id: userA.id, ...valid }]);
        expect(getUser).toHaveBeenCalledExactlyOnceWith("token-a");
        expect(response.headers["cache-control"]).toBe("no-store");
    });

    it.each([0, 1, 2147483647])("accepts integer cents %s", async (amount_cents) => {
        const response = await auth("post").send({ ...valid, amount_cents });
        expect(response.status).toBe(201);
        expect(response.body.purchase.amount_cents).toBe(amount_cents);
    });

    it("updates only specified fields, preserving other data and ownership", async () => {
        seed(idA, userA.id);
        const response = await auth("patch", `${base}/${idA}`).send({ amount_cents: 999, user_id: userB.id, id: idB });
        expect(response.status).toBe(200);
        expect(response.body.purchase).toEqual({ id: idA, ...valid, amount_cents: 999 });
        expect(rows[0].user_id).toBe(userA.id);
        expect(queries[0].filters).toEqual([["eq", "id", idA], ["eq", "user_id", userA.id]]);
        expect(queries[0].payload).toEqual({ amount_cents: 999 });
    });

    it("can edit all three fields and delete the saved purchase", async () => {
        seed(idA, userA.id);
        const changes = { description: "  Lunch  ", amount_cents: 550, purchased_on: "2026-11-19" };
        const edited = await auth("patch", `${base}/${idA}`).send(changes);
        expect(edited.status).toBe(200);
        expect(edited.body.purchase).toEqual({ id: idA, ...changes, description: "Lunch" });
        const removed = await auth("delete", `${base}/${idA}`);
        expect(removed.status).toBe(200);
        expect(removed.body).toEqual(edited.body);
        expect(rows).toEqual([]);
        const again = await auth("delete", `${base}/${idA}`);
        expect(again.status).toBe(404);
        expect(again.body).toEqual({ error: "Food purchase not found." });
    });

    it.each(["patch", "delete"])("returns the same 404 for missing and other users' purchases on %s", async (method) => {
        const other = seed(idB, userB.id);
        for (const id of [idA, idB]) {
            const response = await auth(method, `${base}/${id}?user_id=${userB.id}`).send({ ...valid, user_id: userB.id });
            expect(response.status).toBe(404);
            expect(response.body).toEqual({ error: "Food purchase not found." });
        }
        expect(rows).toEqual([other]);
        for (const query of queries) expect(query.filters).toContainEqual(["eq", "user_id", userA.id]);
    });
});

describe("purchase history", () => {
    it("returns empty history with explicit pagination", async () => {
        const response = await auth("get");
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ purchases: [], limit: 50, offset: 0 });
    });

    it("filters by verified identity and orders by date then ID newest first", async () => {
        seed(idA, userA.id, { purchased_on: "2026-11-18" });
        seed(idB, userA.id);
        const newest = seed("10000000-0000-0000-0000-000000000003", userA.id);
        seed("10000000-0000-0000-0000-000000000004", userB.id);
        const response = await auth("get", `${base}?user_id=${userB.id}`).send({ user_id: userB.id });
        expect(response.status).toBe(200);
        expect(response.body.purchases.map((row) => row.id)).toEqual([newest.id, idB, idA]);
        expect(queries[0].filters).toEqual([["eq", "user_id", userA.id]]);
        expect(queries[0].orders).toEqual([["purchased_on", { ascending: false }], ["id", { ascending: false }]]);
        expect(response.headers["cache-control"]).toBe("no-store");
    });

    it("paginates without losing older purchases", async () => {
        seed(idA, userA.id);
        seed(idB, userA.id);
        const first = await auth("get", `${base}?limit=1`);
        const second = await auth("get", `${base}?limit=1&offset=1`);
        expect(first.body.purchases[0].id).toBe(idB);
        expect(second.body.purchases[0].id).toBe(idA);
        expect(second.body).toMatchObject({ limit: 1, offset: 1 });
    });

    it("retrieves only the requested previous Monday-Sunday week, including both boundaries", async () => {
        for (const [i, purchased_on] of ["2026-11-08", "2026-11-09", "2026-11-15", "2026-11-16"].entries()) {
            seed(`10000000-0000-0000-0000-${String(i).padStart(12, "0")}`, userA.id, { purchased_on });
        }
        const response = await auth("get", `${base}?week=2026-11-15`);
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ week_start: "2026-11-09", week_end: "2026-11-15" });
        expect(response.body.purchases.map((row) => row.purchased_on)).toEqual(["2026-11-15", "2026-11-09"]);
    });
});

describe("weekly spending", () => {
    it("sums only actual purchases with exact cent arithmetic, not food logs", async () => {
        seed(idA, userA.id, { amount_cents: 10 });
        seed(idB, userA.id, { amount_cents: 20 });
        seed("10000000-0000-0000-0000-000000000003", userB.id, { amount_cents: 9000 });
        seed("10000000-0000-0000-0000-000000000004", userA.id, { amount_cents: 8000, purchased_on: "2026-11-15" });
        profiles[0].weekly_food_budget = 0.3;
        const response = await auth("get", `${base}/weekly?week=2026-11-20&user_id=${userB.id}`);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ week_start: "2026-11-16", week_end: "2026-11-22", weekly_budget_cents: 30, total_spent_cents: 30, remaining_budget_cents: 0, over_budget: false });
        expect(queries.map((query) => query.table)).not.toContain("food_logs");
        expect(queries[0].filters).toEqual([["eq", "id", userA.id]]);
        for (const query of queries.slice(1)) expect(query.filters).toContainEqual(["eq", "user_id", userA.id]);
    });

    it("uses all pages, including under a lower Supabase row cap", async () => {
        pageCap = 2;
        for (let i = 0; i < 5; i++) seed(`10000000-0000-0000-0000-${String(i).padStart(12, "0")}`, userA.id, { amount_cents: 101 });
        const response = await auth("get", `${base}/weekly?week=2026-11-20`);
        expect(response.status).toBe(200);
        expect(response.body.total_spent_cents).toBe(505);
        expect(queries.slice(1).map((query) => query.bounds[0])).toEqual([0, 2, 4, 5]);
    });

    it("reports overspending with a negative remaining amount", async () => {
        seed(idA, userA.id, { amount_cents: 6501 });
        const response = await auth("get", `${base}/weekly?week=2026-11-20`);
        expect(response.body).toMatchObject({ weekly_budget_cents: 6000, total_spent_cents: 6501, remaining_budget_cents: -501, over_budget: true });
    });

    it.each([null, "missing"])("supports an unset budget: %s", async (budget) => {
        if (budget === "missing") profiles = [];
        else profiles[0].weekly_food_budget = budget;
        seed(idA, userA.id, { amount_cents: 50 });
        const response = await auth("get", `${base}/weekly?week=2026-11-20`);
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ weekly_budget_cents: null, total_spent_cents: 50, remaining_budget_cents: null, over_budget: null });
    });

    it("treats an explicit zero budget as set and returns zero spending for empty weeks", async () => {
        profiles[0].weekly_food_budget = 0;
        const response = await auth("get", `${base}/weekly?week=2026-11-20`);
        expect(response.body).toMatchObject({ weekly_budget_cents: 0, total_spent_cents: 0, remaining_budget_cents: 0, over_budget: false });
        seed(idA, userA.id, { amount_cents: 1 });
        const spent = await auth("get", `${base}/weekly?week=2026-11-20`);
        expect(spent.body).toMatchObject({ remaining_budget_cents: -1, over_budget: true });
    });

    it.each([[1.005, 101], [10.075, 1008], ["60.50", 6050], [0.004, 0], [0.005, 1], [100000, 10000000]])("converts existing profile budget %s to %s cents", async (budget, cents) => {
        profiles[0].weekly_food_budget = budget;
        const response = await auth("get", `${base}/weekly?week=2026-11-20`);
        expect(response.status).toBe(200);
        expect(response.body.weekly_budget_cents).toBe(cents);
    });

    it.each([
        ["2026-11-16", "2026-11-16", "2026-11-22"],
        ["2026-11-22", "2026-11-16", "2026-11-22"],
        ["2027-01-01", "2026-12-28", "2027-01-03"],
        ["2024-02-29", "2024-02-26", "2024-03-03"],
        ["2026-03-29", "2026-03-23", "2026-03-29"],
    ])("normalizes calendar week %s without timezone shifts", async (week, start, end) => {
        const response = await auth("get", `${base}/weekly?week=${week}`);
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ week_start: start, week_end: end });
    });

    it("defaults to the current UTC week", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date("2026-11-22T23:59:59Z"));
        const response = await auth("get", `${base}/weekly`);
        expect(response.status).toBe(200);
        expect(response.body).toMatchObject({ week_start: "2026-11-16", week_end: "2026-11-22", total_spent_cents: 0, remaining_budget_cents: 6000 });
    });

    it("previous weeks use the current profile budget and reflect edits and deletions", async () => {
        seed(idA, userA.id);
        await auth("patch", `${base}/${idA}`).send({ purchased_on: "2026-11-09", amount_cents: 750 });
        const previous = await auth("get", `${base}/weekly?week=2026-11-15`);
        const current = await auth("get", `${base}/weekly?week=2026-11-20`);
        expect(previous.body).toMatchObject({ total_spent_cents: 750, weekly_budget_cents: 6000 });
        expect(current.body.total_spent_cents).toBe(0);
        await auth("delete", `${base}/${idA}`);
        const deleted = await auth("get", `${base}/weekly?week=2026-11-15`);
        expect(deleted.body.total_spent_cents).toBe(0);
    });
});

const invalidFields = [
    { description: "" }, { description: "  \t " }, { description: "x".repeat(201) }, { description: 7 }, { description: null },
    { amount_cents: -1 }, { amount_cents: 1.5 }, { amount_cents: "123" }, { amount_cents: null }, { amount_cents: true }, { amount_cents: 2147483648 },
    { purchased_on: "2026-02-29" }, { purchased_on: "2026-02-30" }, { purchased_on: "2026-13-01" },
    { purchased_on: "2026-1-01" }, { purchased_on: "2026-11-20T00:00:00Z" }, { purchased_on: "0000-01-01" },
    { purchased_on: "10000-01-01" }, { purchased_on: 20261120 }, { purchased_on: null },
];
describe("validation", () => {
    it.each(["post", "patch"])("rejects invalid fields without querying the database on %s", async (method) => {
        for (const fields of invalidFields) {
            const response = await auth(method, method === "post" ? base : `${base}/${idA}`).send({ ...valid, ...fields });
            expect(response.status, JSON.stringify(fields)).toBe(400);
            expect(response.body.error).toEqual(expect.any(String));
            expect(supabase.from).not.toHaveBeenCalled();
        }
    });

    it.each(["post", "patch"])("rejects non-object, empty and unsupported-only %s bodies", async (method) => {
        for (const body of [null, [], "text", {}, { user_id: userB.id }]) {
            const response = await auth(method, method === "post" ? base : `${base}/${idA}`)
                .set("Content-Type", "application/json").send(JSON.stringify(body));
            expect(response.status).toBe(400);
            expect(response.body.error).toEqual(expect.any(String));
            expect(supabase.from).not.toHaveBeenCalled();
        }
    });

    it("requires every supported field for creation", async () => {
        for (const field of Object.keys(valid)) {
            const body = { ...valid };
            delete body[field];
            const response = await auth("post").send(body);
            expect(response.status).toBe(400);
        }
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each(["patch", "delete"])("rejects invalid UUIDs on %s", async (method) => {
        const response = await auth(method, `${base}/not-a-uuid`).send(valid);
        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: "purchaseId must be a valid UUID." });
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each(["", "2026-02-29", "2026-11-20T00:00:00Z", "9999-12-31", "0000-01-01", "2026-11-20&week=2026-11-21", "[date]"])("rejects invalid or ambiguous week %s on both reads", async (week) => {
        for (const path of [base, `${base}/weekly`]) {
            const response = await auth("get", `${path}?week=${week}`);
            expect(response.status).toBe(400);
            expect(response.body.error).toEqual(expect.any(String));
        }
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each(["limit=0", "limit=101", "limit=1.5", "limit=x", "limit=1&limit=2", "offset=-1", "offset=1.5", "offset=2147483548", "offset=0&offset=1"])("rejects invalid pagination %s", async (query) => {
        const response = await auth("get", `${base}?${query}`);
        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each(["2024-02-29", "0001-01-01", "9999-12-31"])("accepts real supported date %s", async (purchased_on) => {
        const response = await auth("post").send({ ...valid, purchased_on });
        expect(response.status).toBe(201);
        expect(response.body.purchase.purchased_on).toBe(purchased_on);
    });

    it("returns sanitized JSON for malformed and oversized JSON bodies", async () => {
        const malformed = await auth("post").set("Content-Type", "application/json").send('{"description":secret');
        expect(malformed.status).toBe(400);
        expect(malformed.body).toEqual({ error: "Invalid JSON request body." });
        const oversized = await auth("post").send({ description: "x".repeat(110000) });
        expect(oversized.status).toBe(413);
        expect(oversized.body).toEqual({ error: "Request body is too large." });
        expect(oversized.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe.each(endpoints)("%s %s database failures", (method, path) => {
    it.each(["error", "reject", "throw"])("returns generic JSON for %s", async (mode) => {
        if (mode === "throw") supabase.from.mockImplementation(() => { throw new Error("Private database diagnostic"); });
        else failure = { mode, matches: () => true };
        const response = await auth(method, path).send(valid);
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "Could not access food purchases. Please try again later." });
        expect(response.headers["content-type"]).toMatch(/json/);
        expect(response.headers["cache-control"]).toBe("no-store");
    });
});

it.each(["error", "reject"])("returns JSON when weekly purchase retrieval fails after reading the budget: %s", async (mode) => {
    failure = { mode, matches: (query) => query.table === "food_purchases" };
    const response = await auth("get", `${base}/weekly?week=2026-11-20`);
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "Could not access food purchases. Please try again later." });
    expect(queries.map((query) => query.table)).toEqual(["profiles", "food_purchases"]);
});

it("does not report a partial weekly total when a later page fails", async () => {
    seed(idA, userA.id);
    failure = { mode: "error", matches: (query) => query.table === "food_purchases" && query.bounds[0] > 0 };
    const response = await auth("get", `${base}/weekly?week=2026-11-20`);
    expect(response.status).toBe(500);
    expect(response.body).toEqual({ error: "Could not access food purchases. Please try again later." });
});

it("isolates concurrent users across creates, reads, weekly totals and mutations", async () => {
    const [a, b] = await Promise.all([
        auth("post").send({ ...valid, user_id: userB.id }),
        auth("post", base, "token-b").send({ ...valid, amount_cents: 500, user_id: userA.id }),
    ]);
    expect([a.status, b.status]).toEqual([201, 201]);
    const idOfA = a.body.purchase.id, idOfB = b.body.purchase.id;
    const [historyA, historyB, totalA, totalB, editOther, deleteOther] = await Promise.all([
        auth("get", `${base}?user_id=${userB.id}`),
        auth("get", `${base}?user_id=${userA.id}`, "token-b"),
        auth("get", `${base}/weekly?week=2026-11-20&user_id=${userB.id}`),
        auth("get", `${base}/weekly?week=2026-11-20&user_id=${userA.id}`, "token-b"),
        auth("patch", `${base}/${idOfB}`).send({ amount_cents: 1, user_id: userB.id }),
        auth("delete", `${base}/${idOfA}`, "token-b"),
    ]);
    expect(historyA.body.purchases).toEqual([a.body.purchase]);
    expect(historyB.body.purchases).toEqual([b.body.purchase]);
    expect(totalA.body).toMatchObject({ total_spent_cents: 1234, weekly_budget_cents: 6000 });
    expect(totalB.body).toMatchObject({ total_spent_cents: 500, weekly_budget_cents: 2000 });
    expect(editOther.status).toBe(404);
    expect(deleteOther.status).toBe(404);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === idOfB).amount_cents).toBe(500);
});
