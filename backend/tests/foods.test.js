import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

let query;

beforeEach(() => {
    query = {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn(),
    };
    supabase.from.mockReturnValue(query);
});

describe("GET /api/foods", () => {
    it("should return status 200 and a list", async () => {
        const foods = [{ id: "test-food", name: "Test food", calories: 100 }];
        query.select.mockResolvedValue({ data: foods, error: null });

        const response = await request(app).get("/api/foods");

        expect(response.status).toBe(200);
        expect(Array.isArray(response.body)).toBe(true);
        expect(response.body).toEqual(foods);
        expect(supabase.from).toHaveBeenCalledWith("foods");
        expect(query.select).toHaveBeenCalledWith("*");
    });
});

describe("POST /api/foods", () => {
    it("should create a food and return it", async () => {
        const food = { name: "Test food", calories: 100, protein: 10, carbs: 5, fat: 2 };
        query.select.mockResolvedValue({ data: [{ id: "test-food", ...food }], error: null });

        const response = await request(app).post("/api/foods").send(food);

        expect(response.status).toBe(201);
        expect(response.body).toMatchObject(food);
        expect(supabase.from).toHaveBeenCalledWith("foods");
        expect(query.insert).toHaveBeenCalledWith(food);
    });
});
