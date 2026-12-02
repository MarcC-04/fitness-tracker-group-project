import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";
import { CACHE_MAX, CACHE_TTL_MS, mapHits, normaliseQuery, PAGE_SIZE, RATE_MAX, RATE_WINDOW_MS,
    resetSearchState, SEARCH_TIMEOUT_MS } from "../src/foodSearch.js";

// Synthetic fixtures only. No real accounts, database rows or Open Food Facts requests.
const user = { id: "00000000-0000-0000-0000-000000000099", email: "a@example.com" };
const hits = [
    { code: "9310645356686", product_name: "Rolled Oats", brands: ["xx:Coles"], quantity: "1800 g" },
    { code: "4901198103794", product_name: " Quaker Oats ", brands: ["quaker"], quantity: "40 g" },
];
let getUser;
let lookup;

function search(q, token = "token-a") {
    const pending = request(app).get("/api/foods/search");
    if (q !== undefined) pending.query({ q });
    return token ? pending.set("Authorization", `Bearer ${token}`) : pending;
}
function offResponds(body = { hits }, status = 200) {
    fetch.mockResolvedValue({ ok: status >= 200 && status < 300, status, json: async () => body });
}

beforeEach(() => {
    resetSearchState();
    getUser = vi.fn().mockImplementation(async (token) => token === "token-a"
        ? { data: { user }, error: null }
        : { data: { user: null }, error: { code: "bad_jwt" } });
    createClient.mockImplementation(() => ({ auth: { getUser } }));
    lookup = {
        select: vi.fn().mockReturnThis(),
        in: vi.fn().mockResolvedValue({ data: [], error: null }),
    };
    supabase.from.mockReturnValue(lookup);
    vi.stubGlobal("fetch", vi.fn());
    offResponds();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
});

describe("GET /api/foods/search", () => {
    it("returns mapped Open Food Facts results", async () => {
        const response = await search("Rolled Oats");
        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body).toEqual({
            query: "rolled oats",
            results: [
                { barcode: "9310645356686", name: "Rolled Oats", brand: "Coles", quantity: "1800 g", food_id: null },
                { barcode: "4901198103794", name: "Quaker Oats", brand: "quaker", quantity: "40 g", food_id: null },
            ],
        });
    });

    it("asks Search-a-licious only for products with complete nutrition", async () => {
        await search("rolled oats");
        expect(fetch).toHaveBeenCalledOnce();
        const [url, options] = fetch.mock.calls[0];
        const parsed = new URL(url);
        expect(parsed.origin + parsed.pathname).toBe("https://search.openfoodfacts.org/search");
        expect(parsed.searchParams.get("q")).toBe('rolled oats states_tags:"en:nutrition-facts-completed"');
        expect(parsed.searchParams.get("page_size")).toBe(String(PAGE_SIZE));
        expect(parsed.searchParams.get("fields")).toBe("code,product_name,brands,quantity");
        expect(options.headers["User-Agent"]).toMatch(/GetFitGetRich/);
        expect(options.signal).toBeInstanceOf(AbortSignal);
    });

    it("strips query syntax so users can't change the filter", async () => {
        await search('oats OR states_tags:"anything" (x)*');
        const q = new URL(fetch.mock.calls[0][0]).searchParams.get("q");
        expect(q).toBe('oats or states tags anything x states_tags:"en:nutrition-facts-completed"');
    });

    it("links results that are already saved locally", async () => {
        lookup.in.mockResolvedValue({ data: [{ id: 42, barcode: "4901198103794" }], error: null });
        const response = await search("oats");
        expect(supabase.from).toHaveBeenCalledWith("foods");
        expect(lookup.select).toHaveBeenCalledWith("id, barcode");
        expect(lookup.in).toHaveBeenCalledWith("barcode", ["9310645356686", "4901198103794"]);
        expect(response.body.results.map((result) => result.food_id)).toEqual([null, 42]);
    });

    it.each(["returned", "thrown"])("still returns results when the saved-food lookup fails (%s)", async (mode) => {
        if (mode === "returned") lookup.in.mockResolvedValue({ data: null, error: { message: "Private diagnostic" } });
        else lookup.in.mockRejectedValue(new Error("Private diagnostic"));
        const response = await search("oats");
        expect(response.status).toBe(200);
        expect(response.body.results).toHaveLength(2);
        expect(JSON.stringify(response.body)).not.toContain("Private diagnostic");
    });

    it("skips the database when there are no results", async () => {
        offResponds({ hits: [] });
        const response = await search("zzzz");
        expect(response.status).toBe(200);
        expect(response.body.results).toEqual([]);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each([undefined, "Bearer bad"])("requires authentication %# before searching", async (auth) => {
        const pending = request(app).get("/api/foods/search").query({ q: "oats" });
        if (auth) pending.set("Authorization", auth);
        const response = await pending;
        expect(response.status).toBe(401);
        expect(fetch).not.toHaveBeenCalled();
    });

    it.each([
        ["missing", undefined],
        ["one character", "a"],
        ["only symbols", "!!! ** ::"],
        ["too long", "a".repeat(101)],
    ])("rejects a %s query with 400", async (label, q) => {
        const response = await search(q);
        expect(response.status).toBe(400);
        expect(fetch).not.toHaveBeenCalled();
    });

    it("rejects repeated q parameters", async () => {
        const response = await request(app).get("/api/foods/search?q=oats&q=milk").set("Authorization", "Bearer token-a");
        expect(response.status).toBe(400);
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe("search caching and rate limiting", () => {
    it("serves a repeated query from cache, ignoring case and spacing", async () => {
        await search("Rolled Oats");
        const second = await search("  rolled   OATS ");
        expect(second.status).toBe(200);
        expect(second.body.results).toHaveLength(2);
        expect(fetch).toHaveBeenCalledOnce();
    });

    it("searches again after the cache expires", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        await search("oats");
        vi.setSystemTime(Date.now() + CACHE_TTL_MS + 1);
        await search("oats");
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("does not cache failures", async () => {
        offResponds({}, 503);
        expect((await search("oats")).status).toBe(502);
        offResponds();
        expect((await search("oats")).status).toBe(200);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("limits outgoing searches across all users, but still serves cached ones", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        for (let i = 0; i < RATE_MAX; i++) expect((await search(`food ${i}`)).status).toBe(200);
        const limited = await search("one more");
        expect(limited.status).toBe(429);
        expect(limited.body.error).toMatch(/busy/);
        expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);
        expect(fetch).toHaveBeenCalledTimes(RATE_MAX);
        expect((await search("food 0")).status).toBe(200);

        vi.setSystemTime(Date.now() + RATE_WINDOW_MS);
        expect((await search("one more")).status).toBe(200);
    });

    it("evicts the oldest cache entry when full", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        for (let i = 0; i <= CACHE_MAX; i++) {
            if (i % RATE_MAX === 0) vi.setSystemTime(Date.now() + RATE_WINDOW_MS);
            await search(`food ${i}`);
        }
        fetch.mockClear();
        vi.setSystemTime(Date.now() + RATE_WINDOW_MS);
        await search(`food ${CACHE_MAX}`);
        expect(fetch).not.toHaveBeenCalled();
        await search("food 0");
        expect(fetch).toHaveBeenCalledOnce();
    });
});

describe("Open Food Facts failures", () => {
    it("passes on Open Food Facts rate limiting as 429", async () => {
        offResponds({}, 429);
        const response = await search("oats");
        expect(response.status).toBe(429);
        expect(response.headers["retry-after"]).toBe("60");
    });

    it.each([500, 503, 404])("returns 502 for upstream status %s", async (status) => {
        offResponds({ error: "Private diagnostic" }, status);
        const response = await search("oats");
        expect(response.status).toBe(502);
        expect(JSON.stringify(response.body)).not.toContain("Private diagnostic");
    });

    it.each([
        ["no hits array", { results: [] }],
        ["null body", null],
    ])("returns 502 for %s", async (label, body) => {
        offResponds(body);
        expect((await search("oats")).status).toBe(502);
    });

    it("returns 502 for an unparseable body", async () => {
        fetch.mockResolvedValue({ ok: true, status: 200, json: async () => JSON.parse("<html>") });
        expect((await search("oats")).status).toBe(502);
    });

    it("returns 502 when the request fails", async () => {
        fetch.mockRejectedValue(new TypeError("fetch failed"));
        expect((await search("oats")).status).toBe(502);
    });

    it("times out a hung request after five seconds and aborts it", async () => {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
        let signal;
        fetch.mockImplementation((url, options) => { signal = options.signal; return new Promise(() => {}); });
        const pending = search("oats").then((response) => response);
        await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
        await vi.advanceTimersByTimeAsync(SEARCH_TIMEOUT_MS);
        const response = await pending;
        expect(response.status).toBe(504);
        expect(signal.aborted).toBe(true);
    });
});

describe("result mapping", () => {
    it("drops hits without a valid barcode or name and removes duplicates", () => {
        expect(mapHits({ hits: [
            hits[0],
            { ...hits[0], product_name: "Duplicate" },
            { code: "123", product_name: "Short barcode" },
            { code: "12345678", product_name: "" },
            { code: "12345678", product_name: "Bad\0name" },
            { code: "87654321" },
            null,
            "text",
            { code: "11112222", product_name: "No brand" },
        ] })).toEqual([
            { barcode: "9310645356686", name: "Rolled Oats", brand: "Coles", quantity: "1800 g" },
            { barcode: "11112222", name: "No brand", brand: null, quantity: null },
        ]);
    });

    it.each([
        [["xx:Coles", "other"], "Coles"],
        [["en:tesco"], "tesco"],
        ["Brand A, Brand B", "Brand A"],
        [[], null],
        [[42], null],
        [undefined, null],
    ])("maps brands %j to %j", (brands, expected) => {
        expect(mapHits({ hits: [{ code: "12345678", product_name: "X", brands }] })[0].brand).toBe(expected);
    });

    it("normalises queries", () => {
        expect(normaliseQuery("  Crème   Fraîche ")).toBe("crème fraîche");
        expect(normaliseQuery("ben & jerry's")).toBe("ben jerry's");
        expect(normaliseQuery("7-up")).toBe("7-up");
        expect(normaliseQuery("oats -milk 'bran")).toBe("oats milk bran");
        expect(normaliseQuery("--")).toBe(null);
        expect(normaliseQuery("ｏａｔｓ")).toBe("oats");
        expect(normaliseQuery(["oats"])).toBe(null);
    });
});
