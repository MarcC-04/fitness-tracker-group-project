import { describe, it, expect, beforeEach, vi } from "vitest";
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
