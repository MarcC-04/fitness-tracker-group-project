import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

const testUserId = "00000000-0000-0000-0000-000000000099";
const testDate = "2026-01-01";
let foodId;

beforeAll(async () => {
    const { data } = await supabase
        .from("foods")
        .insert({ name: "Test food", calories: 200, protein: 20, carbs: 10, fat: 5 })
        .select();
    foodId = data[0].id;
});

afterAll(async () => {
    await supabase.from("food_logs").delete().eq("user_id", testUserId);
    await supabase.from("foods").delete().eq("id", foodId);
});

describe("POST /api/food-logs", () => {
    it("should log an entry and return it", async () => {
        const entry = {
            user_id: testUserId,
            food_id: foodId,
            grams: 150,
            eaten_at: `${testDate}T12:00:00Z`,
        };

        const response = await request(app).post("/api/food-logs").send(entry);

        expect(response.status).toBe(201);
        expect(response.body.user_id).toBe(testUserId);
        expect(response.body.food_id).toBe(foodId);
        expect(response.body.grams).toBe(150);
    });
});

describe("GET /api/food-logs", () => {
    it("should return the user's entries for the day", async () => {
        const response = await request(app).get(
            `/api/food-logs?user_id=${testUserId}&date=${testDate}`
        );

        expect(response.status).toBe(200);
        expect(response.body.length).toBe(1);
        expect(response.body[0].foods.name).toBe("Test food");
    });

    it("should return 400 if user_id or date is missing", async () => {
        const response = await request(app).get("/api/food-logs");

        expect(response.status).toBe(400);
    });
});

describe("GET /api/food-logs/totals", () => {
    it("should return the day's macro totals", async () => {
        const response = await request(app).get(
            `/api/food-logs/totals?user_id=${testUserId}&date=${testDate}`
        );

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ calories: 300, protein: 30, carbs: 15, fat: 7.5 });
    });
});

