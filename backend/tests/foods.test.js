import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

// Synthetic fixtures only. No real accounts or database rows are used.
const user = { id: "00000000-0000-0000-0000-000000000099", email: "a@example.com" };
const food = { name: "Test food", calories: 100, protein: 10, carbs: 5, fat: 2 };
let getUser;
let query;

function create(body) {
    return request(app).post("/api/foods").set("Authorization", "Bearer token-a").send(body);
}

beforeEach(() => {
    getUser = vi.fn().mockImplementation(async (token) => token === "token-a"
        ? { data: { user }, error: null }
        : { data: { user: null }, error: { code: "bad_jwt" } });
    createClient.mockImplementation(() => ({ auth: { getUser } }));
    query = {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn(),
    };
    supabase.from.mockReturnValue(query);
});

describe("GET /api/foods", () => {
    it("should return status 200 and a list without authentication", async () => {
        const foods = [{ id: 1, name: "Test food", calories: 100 }];
        query.select.mockResolvedValue({ data: foods, error: null });

        const response = await request(app).get("/api/foods");

        expect(response.status).toBe(200);
        expect(response.body).toEqual(foods);
        expect(supabase.from).toHaveBeenCalledWith("foods");
        expect(query.select).toHaveBeenCalledWith("*");
    });

    it("hides database diagnostics", async () => {
        query.select.mockResolvedValue({ data: null, error: { message: "Private diagnostic" } });
        const response = await request(app).get("/api/foods");
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("Private diagnostic");
    });
});

describe("POST /api/foods", () => {
    it("should create a food and return it", async () => {
        query.select.mockResolvedValue({ data: [{ id: 1, ...food }], error: null });

        const response = await create(food);

        expect(response.status).toBe(201);
        expect(response.body).toMatchObject(food);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).toHaveBeenCalledWith("foods");
        expect(query.insert).toHaveBeenCalledWith(food);
    });

    it("trims the name and drops unknown fields", async () => {
        query.select.mockResolvedValue({ data: [{ id: 1, ...food }], error: null });
        const response = await create({ ...food, name: "  Test food  ", id: 99, barcode: "123" });
        expect(response.status).toBe(201);
        expect(query.insert).toHaveBeenCalledWith(food);
    });

    it.each([undefined, "Bearer bad"])("rejects missing or invalid credentials %# before accessing the database", async (auth) => {
        const pending = request(app).post("/api/foods").send(food);
        if (auth) pending.set("Authorization", auth);
        const response = await pending;
        expect(response.status).toBe(401);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each([
        ["missing name", { ...food, name: undefined }],
        ["blank name", { ...food, name: "   " }],
        ["long name", { ...food, name: "x".repeat(201) }],
        ["string calories", { ...food, calories: "100" }],
        ["negative protein", { ...food, protein: -1 }],
        ["carbs over 100g", { ...food, carbs: 101 }],
        ["calories over 1000", { ...food, calories: 1001 }],
        ["missing fat", { ...food, fat: undefined }],
        ["array body", [food]],
    ])("rejects %s with 400", async (label, body) => {
        const response = await create(body);
        expect(response.status).toBe(400);
        expect(response.body).toHaveProperty("error");
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("rejects malformed JSON without leaking parser details", async () => {
        const response = await request(app).post("/api/foods").set("Authorization", "Bearer token-a")
            .set("Content-Type", "application/json").send("{bad");
        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: "Invalid JSON request body." });
    });

    it("hides database diagnostics", async () => {
        query.select.mockResolvedValue({ data: null, error: { message: "Private diagnostic" } });
        const response = await create(food);
        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("Private diagnostic");
    });
});
describe("GET /api/foods/barcode/:barcode", () => {
    const barcode = "3017620422003";
    const offProduct = {
        product_name: "Nutella",
        nutriments: {
            "energy-kcal_100g": 539,
            proteins_100g: 6.3,
            carbohydrates_100g: 57.5,
            fat_100g: 30.9,
        },
    };
    const mappedFood = {
        name: "Nutella",
        calories: 539,
        protein: 6.3,
        carbs: 57.5,
        fat: 30.9,
        barcode,
    };

    beforeEach(() => {
        query.select = vi.fn().mockReturnThis();
        query.eq = vi.fn().mockReturnThis();
        query.maybeSingle = vi.fn().mockResolvedValue({ data: null, error: null });
        query.single = vi.fn(async () => ({
            data: { id: 2, ...query.insert.mock.calls.at(-1)[0] }, error: null,
        }));
        vi.stubGlobal("fetch", vi.fn());
        mockOff();
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it("returns a food already in the database without calling Open Food Facts", async () => {
        const food = { id: 1, ...mappedFood };
        query.maybeSingle.mockResolvedValue({ data: food, error: null });

        const response = await request(app).get(`/api/foods/barcode/${barcode}`).set("Authorization", "Bearer token-a");

        expect(response.status).toBe(200);
        expect(response.body).toEqual(food);
        expect(query.eq).toHaveBeenCalledWith("barcode", barcode);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("fetches from Open Food Facts, saves the food and returns 201", async () => {
        query.maybeSingle.mockResolvedValue({ data: null, error: null });
        fetch.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ status: 1, product: offProduct }),
        });
        query.single.mockResolvedValue({ data: { id: 2, ...mappedFood }, error: null });

        const response = await request(app).get(`/api/foods/barcode/${barcode}`).set("Authorization", "Bearer token-a");

        expect(response.status).toBe(201);
        expect(response.body).toEqual({ id: 2, ...mappedFood });
        expect(query.insert).toHaveBeenCalledWith(mappedFood);
    });

    it("returns 404 when Open Food Facts doesn't have the product", async () => {
        query.maybeSingle.mockResolvedValue({ data: null, error: null });
        fetch.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({ status: 0 }),
        });

        const response = await request(app).get("/api/foods/barcode/0000000000000").set("Authorization", "Bearer token-a");

        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Food not found" });
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("returns 502 when Open Food Facts is unavailable", async () => {
        query.maybeSingle.mockResolvedValue({ data: null, error: null });
        fetch.mockResolvedValue({ ok: false, status: 503 });

        const response = await request(app).get(`/api/foods/barcode/${barcode}`).set("Authorization", "Bearer token-a");

        expect(response.status).toBe(502);
        expect(query.insert).not.toHaveBeenCalled();
    });

    function mockOff(payload = { status: 1, product: offProduct }, status = 200) {
        const json = vi.fn().mockResolvedValue(payload);
        fetch.mockResolvedValue({ ok: status >= 200 && status < 300, status, json });
        return json;
    }

    function lookup(value = barcode) {
        return request(app).get("/api/foods/barcode/" + encodeURIComponent(value)).set("Authorization", "Bearer token-a");
    }

    it.each(["96385074", "036000291452", barcode, "03017620422003"])(
        "accepts supported numeric barcode %s without losing leading zeros",
        async (value) => {
            const food = { id: 1, ...mappedFood, barcode: value };
            query.maybeSingle.mockResolvedValue({ data: food, error: null });

            const response = await lookup(value);

            expect(response.status).toBe(200);
            expect(response.body).toEqual(food);
            expect(query.eq).toHaveBeenCalledWith("barcode", value);
            expect(fetch).not.toHaveBeenCalled();
        }
    );

    it.each([
        "123abc456", "123", "123456789", "1234567890", "12345678901",
        "123456789012345", "123456789012345678901234567890", " ",
        barcode + "?fields=product_name,nutriments#", barcode + "/extra",
        "../" + barcode, barcode + "#fragment", barcode + "&fields=product_name",
    ])("rejects malformed barcode %s before database or API access", async (value) => {
        const response = await lookup(value);

        expect(response.status).toBe(400);
        expect(response.headers["content-type"]).toContain("application/json");
        expect(response.body.error).toEqual(expect.any(String));
        expect(supabase.from).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([undefined, "Bearer bad", "Basic fixture"])("requires authentication %# before any lookup", async (auth) => {
        const pending = request(app).get(`/api/foods/barcode/${barcode}`);
        if (auth) pending.set("Authorization", auth);
        const response = await pending;

        expect(response.status).toBe(401);
        expect(response.headers["www-authenticate"]).toBe("Bearer");
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
    });

    it("marks successful lookups as private", async () => {
        query.maybeSingle.mockResolvedValue({ data: { id: 2, ...mappedFood }, error: null });
        const response = await lookup();

        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
    });

    it.each(["/api/foods/barcode", "/api/foods/barcode/", "/api/foods/barcode/%ZZ"])(
        "returns JSON 400 for missing or undecodable barcode at %s",
        async (path) => {
            const response = await request(app).get(path).set("Authorization", "Bearer token-a");

            expect(response.status).toBe(400);
            expect(response.headers["content-type"]).toContain("application/json");
            expect(supabase.from).not.toHaveBeenCalled();
            expect(fetch).not.toHaveBeenCalled();
        }
    );

    it("preserves an uncached leading-zero barcode in the request and insert", async () => {
        const value = "036000291452";
        const response = await lookup(value);

        expect(response.status).toBe(201);
        expect(response.body.barcode).toBe(value);
        expect(query.insert).toHaveBeenCalledWith({ ...mappedFood, barcode: value });
        expect(fetch).toHaveBeenCalledWith(
            "https://world.openfoodfacts.org/api/v2/product/" + value +
            ".json?fields=product_name,nutriments",
            expect.objectContaining({
                headers: { "User-Agent": "GetFitGetRich/1.0 (CS353 student project)" },
                signal: expect.any(AbortSignal),
            })
        );
    });

    it("uses per-100g kcal and macros rather than serving values or kJ", async () => {
        mockOff({
            status: 1,
            product: {
                ...offProduct,
                nutrition_data_per: "serving",
                serving_quantity: 25,
                nutriments: {
                    ...offProduct.nutriments,
                    "energy-kcal_serving": 134.75,
                    energy_100g: 2255,
                    proteins_serving: 1.575,
                    carbohydrates_serving: 14.375,
                    fat_serving: 7.725,
                },
            },
        });

        const response = await lookup();

        expect(response.status).toBe(201);
        expect(query.insert).toHaveBeenCalledWith(mappedFood);
    });

    it.each(["energy-kj_100g", "energy_100g"])("converts %s from kJ to kcal per 100g", async (field) => {
        const nutriments = { ...offProduct.nutriments, [field]: 2255 };
        delete nutriments["energy-kcal_100g"];
        mockOff({ status: 1, product: { ...offProduct, nutriments } });

        const response = await lookup();

        expect(response.status).toBe(201);
        const expected = { ...mappedFood, calories: 2255 / 4.184 };
        expect(query.insert).toHaveBeenCalledWith(expected);
        expect(response.body.calories).toBeCloseTo(538.9579, 3);
    });

    it("uses the canonical kJ field in preference to the legacy energy field", async () => {
        const nutriments = { ...offProduct.nutriments, "energy-kcal_100g": null, "energy-kj_100g": 2255, energy_100g: 1 };
        mockOff({ status: 1, product: { ...offProduct, nutriments } });

        expect((await lookup()).status).toBe(201);
        expect(query.insert).toHaveBeenCalledWith({ ...mappedFood, calories: 2255 / 4.184 });
    });

    it("accepts genuine numeric zeros", async () => {
        const nutriments = Object.fromEntries(Object.keys(offProduct.nutriments).map((key) => [key, 0]));
        mockOff({ status: 1, product: { ...offProduct, nutriments } });

        const response = await lookup();

        expect(response.status).toBe(201);
        expect(query.insert).toHaveBeenCalledWith({ ...mappedFood, calories: 0, protein: 0, carbs: 0, fat: 0 });
    });

    describe.each(["energy-kcal_100g", "proteins_100g", "carbohydrates_100g", "fat_100g"])(
        "%s validation",
        (field) => {
            it.each([
                ["negative", -1], ["NaN", NaN], ["infinity", Infinity], ["negative infinity", -Infinity],
                ["numeric string", "12.5"], ["nonnumeric string", "oops"], ["null", null],
                ["missing", undefined], ["array", [7]], ["object", { value: 7 }], ["boolean", true],
            ])("rejects %s before inserting", async (label, value) => {
                const nutriments = { ...offProduct.nutriments, [field]: value };
                mockOff({ status: 1, product: { ...offProduct, nutriments } });

                const response = await lookup();

                expect(response.status).toBe(502);
                expect(response.headers["content-type"]).toContain("application/json");
                expect(response.body.error).toEqual(expect.any(String));
                expect(query.insert).not.toHaveBeenCalled();
            });
        }
    );

    it.each([undefined, null, [], "unexpected", 1, {}])(
        "rejects missing or malformed nutriments %# without fabricating zeros",
        async (nutriments) => {
            mockOff({ status: 1, product: { ...offProduct, nutriments } });

            expect((await lookup()).status).toBe(502);
            expect(query.insert).not.toHaveBeenCalled();
        }
    );

    it("rejects a partially populated product instead of caching missing macros as zero", async () => {
        mockOff({
            status: 1,
            product: { ...offProduct, nutriments: { "energy-kcal_100g": 539, proteins_100g: 6.3 } },
        });

        expect((await lookup()).status).toBe(502);
        expect(query.insert).not.toHaveBeenCalled();
    });

    it.each([-1, Infinity, "oops"])("does not hide invalid kcal %# behind a valid kJ fallback", async (calories) => {
        mockOff({
            status: 1,
            product: { ...offProduct, nutriments: { ...offProduct.nutriments, "energy-kcal_100g": calories, energy_100g: 2255 } },
        });

        expect((await lookup()).status).toBe(502);
        expect(query.insert).not.toHaveBeenCalled();
    });

    it.each([-1, Infinity, "2255", [2255], { value: 2255 }])("rejects invalid kJ fallback %#", async (kilojoules) => {
        const nutriments = { ...offProduct.nutriments, energy_100g: kilojoules };
        delete nutriments["energy-kcal_100g"];
        mockOff({ status: 1, product: { ...offProduct, nutriments } });

        expect((await lookup()).status).toBe(502);
        expect(query.insert).not.toHaveBeenCalled();
    });

    it.each([undefined, null, "", "   "])("retains a safe fallback for missing or blank names %#", async (product_name) => {
        mockOff({ status: 1, product: { ...offProduct, product_name } });

        const response = await lookup();

        expect(response.status).toBe(201);
        expect(query.insert).toHaveBeenCalledWith({ ...mappedFood, name: "Unknown product" });
        expect(response.body.name).toBe("Unknown product");
    });

    it("trims a valid product name", async () => {
        mockOff({ status: 1, product: { ...offProduct, product_name: "  Nutella  " } });

        expect((await lookup()).status).toBe(201);
        expect(query.insert).toHaveBeenCalledWith(mappedFood);
    });

    it.each([123, false, [], ["bad"], {}, { bad: true }, "Bad\0name"])(
        "rejects malformed product names %# before inserting",
        async (product_name) => {
            mockOff({ status: 1, product: { ...offProduct, product_name } });

            expect((await lookup()).status).toBe(502);
            expect(query.insert).not.toHaveBeenCalled();
        }
    );

    it.each([
        null, [], {}, { status: 1 }, { status: "1", product: offProduct },
        { status: 2, product: offProduct }, { status: 1, product: null },
        { status: 1, product: [] }, { status: 1, product: "unexpected" },
    ])("returns JSON 502 for malformed API structure %#", async (payload) => {
        mockOff(payload);

        const response = await lookup();

        expect(response.status).toBe(502);
        expect(response.headers["content-type"]).toContain("application/json");
        expect(query.insert).not.toHaveBeenCalled();
    });

    it.each([429, 500, 503])("returns JSON 502 for upstream HTTP %s without parsing its body", async (status) => {
        const json = mockOff(null, status);

        const response = await lookup();

        expect(response.status).toBe(502);
        expect(response.body).toEqual({ error: "Food database unavailable" });
        expect(json).not.toHaveBeenCalled();
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("preserves upstream HTTP 404 without attempting to parse its body", async () => {
        const json = mockOff(null, 404);

        const response = await lookup();

        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Food not found" });
        expect(json).not.toHaveBeenCalled();
        expect(query.insert).not.toHaveBeenCalled();
    });

    it.each([
        [new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }), 502],
        [new DOMException("upstream timed out", "TimeoutError"), 504],
    ])("returns a JSON error for a rejected fetch %#", async (failure, status) => {
        fetch.mockRejectedValue(failure);

        const response = await lookup();

        expect(response.status).toBe(status);
        expect(response.headers["content-type"]).toContain("application/json");
        expect(response.body.error).toEqual(expect.any(String));
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("returns JSON 502 for invalid JSON", async () => {
        fetch.mockResolvedValue({ ok: true, status: 200, json: async () => JSON.parse("<html>upstream error</html>") });

        const response = await lookup();

        expect(response.status).toBe(502);
        expect(response.body).toEqual({ error: "Food database unavailable" });
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("bounds a permanently pending fetch and aborts it", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        let signal;
        let markStarted;
        const started = new Promise((resolve) => { markStarted = resolve; });
        fetch.mockImplementation((url, options) => {
            signal = options.signal;
            markStarted();
            return new Promise(() => {});
        });

        const pending = lookup().then((response) => response);
        await started;
        await vi.advanceTimersByTimeAsync(5000);
        const response = await pending;

        expect(response.status).toBe(504);
        expect(response.body).toEqual({ error: "Food database request timed out" });
        expect(signal.aborted).toBe(true);
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("uses one five-second deadline for fetching and parsing a permanently pending body", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        let signal;
        let markStarted;
        let markParsing;
        const started = new Promise((resolve) => { markStarted = resolve; });
        const parsing = new Promise((resolve) => { markParsing = resolve; });
        fetch.mockImplementation((url, options) => {
            signal = options.signal;
            markStarted();
            return new Promise((resolve) => {
                setTimeout(() => resolve({
                    ok: true,
                    status: 200,
                    json: () => {
                        markParsing();
                        return new Promise(() => {});
                    },
                }), 3000);
            });
        });

        const pending = lookup().then((response) => response);
        await started;
        await vi.advanceTimersByTimeAsync(3000);
        await parsing;
        await vi.advanceTimersByTimeAsync(1999);
        expect(signal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        const response = await pending;

        expect(response.status).toBe(504);
        expect(response.body).toEqual({ error: "Food database request timed out" });
        expect(signal.aborted).toBe(true);
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("recovers from two concurrent cache misses by rereading the winning insert", async () => {
        const rows = new Map();
        const writes = [];
        const filters = [];
        let reads = 0;
        let releaseMisses;
        const bothMissed = new Promise((resolve) => { releaseMisses = resolve; });
        supabase.from.mockImplementation((table) => {
            expect(table).toBe("foods");
            let value;
            let key;
            return {
                select() { return this; },
                eq(column, expected) { filters.push([column, expected]); key = expected; return this; },
                async maybeSingle() {
                    reads++;
                    if (reads <= 2) {
                        if (reads === 2) releaseMisses();
                        await bothMissed;
                        return { data: null, error: null };
                    }
                    return { data: rows.get(key) ?? null, error: null };
                },
                insert(payload) { value = payload; writes.push(payload); return this; },
                async single() {
                    if (rows.has(value.barcode)) {
                        return { data: null, error: { code: "23505", message: "duplicate barcode" } };
                    }
                    const food = { id: 2, ...value };
                    rows.set(value.barcode, food);
                    return { data: food, error: null };
                },
            };
        });

        const responses = await Promise.all([lookup(), lookup()]);

        expect(responses.map((response) => response.status).sort()).toEqual([200, 201]);
        expect(responses[0].body).toEqual({ id: 2, ...mappedFood });
        expect(responses[1].body).toEqual(responses[0].body);
        expect(rows.size).toBe(1);
        expect(writes).toEqual([mappedFood, mappedFood]);
        expect(reads).toBe(3);
        expect(filters).toEqual(Array(3).fill(["barcode", barcode]));
    });

    it("preserves an unrelated insert error without retrying the cache", async () => {
        query.single.mockResolvedValue({ data: null, error: { code: "23514", message: "constraint failed" } });

        const response = await lookup();

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "constraint failed" });
        expect(query.maybeSingle).toHaveBeenCalledTimes(1);
    });

    it("preserves a duplicate error if rereading finds no cached row", async () => {
        query.single.mockResolvedValue({ data: null, error: { code: "23505", message: "duplicate key" } });

        const response = await lookup();

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "duplicate key" });
        expect(query.maybeSingle).toHaveBeenCalledTimes(2);
    });

    it("preserves a database error while rereading a concurrent insert", async () => {
        query.single.mockResolvedValue({ data: null, error: { code: "23505", message: "duplicate key" } });
        query.maybeSingle
            .mockResolvedValueOnce({ data: null, error: null })
            .mockResolvedValueOnce({ data: null, error: { message: "cache read failed" } });

        const response = await lookup();

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "cache read failed" });
    });

    it("preserves an initial cache-read error without calling Open Food Facts", async () => {
        query.maybeSingle.mockResolvedValue({ data: null, error: { message: "cache read failed" } });

        const response = await lookup();

        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "cache read failed" });
        expect(fetch).not.toHaveBeenCalled();
        expect(query.insert).not.toHaveBeenCalled();
    });

});
