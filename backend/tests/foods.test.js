import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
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
        query.maybeSingle = vi.fn();
        query.single = vi.fn();
        vi.stubGlobal("fetch", vi.fn());
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("returns a food already in the database without calling Open Food Facts", async () => {
        const food = { id: 1, ...mappedFood };
        query.maybeSingle.mockResolvedValue({ data: food, error: null });

        const response = await request(app).get(`/api/foods/barcode/${barcode}`);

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

        const response = await request(app).get(`/api/foods/barcode/${barcode}`);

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

        const response = await request(app).get("/api/foods/barcode/0000000000000");

        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Food not found" });
        expect(query.insert).not.toHaveBeenCalled();
    });

    it("returns 502 when Open Food Facts is unavailable", async () => {
        query.maybeSingle.mockResolvedValue({ data: null, error: null });
        fetch.mockResolvedValue({ ok: false, status: 503 });

        const response = await request(app).get(`/api/foods/barcode/${barcode}`);

        expect(response.status).toBe(502);
        expect(query.insert).not.toHaveBeenCalled();
    });
});
