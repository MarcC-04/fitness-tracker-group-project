import { describe, it, expect, beforeEach, vi } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

// These are in-memory fixtures, not records in a Supabase project.
const testUserId = "00000000-0000-0000-0000-000000000099";
const testDate = "2026-01-01";
const foodId = "test-food";
let query;

beforeEach(() => {
    query = {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        gte: vi.fn().mockReturnThis(),
        lte: vi.fn(),
    };
    supabase.from.mockReturnValue(query);
});

describe("POST /api/food-logs", () => {
    it("should log an entry and return it", async () => {
        const entry = {
            user_id: testUserId,
            food_id: foodId,
            grams: 150,
            eaten_at: `${testDate}T12:00:00Z`,
        };
        query.select.mockResolvedValue({ data: [{ id: "test-log", ...entry }], error: null });

        const response = await request(app).post("/api/food-logs").send(entry);

        expect(response.status).toBe(201);
        expect(response.body.user_id).toBe(testUserId);
        expect(response.body.food_id).toBe(foodId);
        expect(response.body.grams).toBe(150);
        expect(supabase.from).toHaveBeenCalledWith("food_logs");
        expect(query.insert).toHaveBeenCalledWith(entry);
    });
});

describe("GET /api/food-logs", () => {
    it("should return the user's entries for the day", async () => {
        query.lte.mockResolvedValue({
            data: [{
                id: "test-log",
                user_id: testUserId,
                food_id: foodId,
                grams: 150,
                foods: { name: "Test food" },
            }],
            error: null,
        });

        const response = await request(app).get(
            `/api/food-logs?user_id=${testUserId}&date=${testDate}`
        );

        expect(response.status).toBe(200);
        expect(response.body.length).toBe(1);
        expect(response.body[0].foods.name).toBe("Test food");
        expect(supabase.from).toHaveBeenCalledWith("food_logs");
        expect(query.select).toHaveBeenCalledWith("*, foods(*)");
        expect(query.eq).toHaveBeenCalledWith("user_id", testUserId);
        expect(query.gte).toHaveBeenCalledWith("eaten_at", `${testDate}T00:00:00Z`);
        expect(query.lte).toHaveBeenCalledWith("eaten_at", `${testDate}T23:59:59.999Z`);
    });

    it("should return 400 if user_id or date is missing", async () => {
        const response = await request(app).get("/api/food-logs");

        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("GET /api/food-logs/totals", () => {
    it("should return the day's macro totals", async () => {
        query.lte.mockResolvedValue({
            data: [{ grams: 150, foods: { calories: 200, protein: 20, carbs: 10, fat: 5 } }],
            error: null,
        });

        const response = await request(app).get(
            `/api/food-logs/totals?user_id=${testUserId}&date=${testDate}`
        );

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ calories: 300, protein: 30, carbs: 15, fat: 7.5 });
        expect(supabase.from).toHaveBeenCalledWith("food_logs");
        expect(query.eq).toHaveBeenCalledWith("user_id", testUserId);
    });
});
