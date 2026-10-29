import { describe, it, expect, afterAll } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

const createdIds = [];

afterAll(async () => {
    if (createdIds.length > 0) {
        await supabase.from("foods").delete().in("id", createdIds);
    }
});

describe("GET /api/foods", () => {
    it("should return status 200 and a list", async () => {
        const response = await request(app).get("/api/foods");

        expect(response.status).toBe(200);
        expect(Array.isArray(response.body)).toBe(true);
    });
});

describe("POST /api/foods", () => {
    it("should create a food and return it", async () => {
        const food = { name: "Test food", calories: 100, protein: 10, carbs: 5, fat: 2 };

        const response = await request(app).post("/api/foods").send(food);

        expect(response.status).toBe(201);
        expect(response.body).toMatchObject(food);

        createdIds.push(response.body.id);
    });
});
