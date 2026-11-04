import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/supabase.js";
import app from "../src/app.js";

// Synthetic, in-memory fixtures. No real users or database rows are involved.
const userA = { id: "user-a", email: "a@example.com" };
const bearer = "Bearer test-token";
let getUser;
let query;

beforeEach(() => {
    getUser = vi.fn().mockResolvedValue({ data: { user: userA }, error: null });
    createClient.mockImplementation(() => ({ auth: { getUser } }));

    query = {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        upsert: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn(),
        single: vi.fn(),
    };
    supabase.from.mockReturnValue(query);
});

describe("profile routes require a logged-in user", () => {
    it.each([
        ["get", "/api/profile"],
        ["put", "/api/profile"],
    ])("%s %s returns 401 without a bearer token", async (method, path) => {
        const response = await request(app)[method](path).send({ display_name: "Rakib" });

        expect(response.status).toBe(401);
        expect(response.headers["www-authenticate"]).toBe("Bearer");
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("GET /api/profile", () => {
    it("returns the verified user's own profile and ignores a user_id parameter", async () => {
        query.maybeSingle.mockResolvedValue({
            data: {
                id: userA.id,
                display_name: "Rakib",
                height_cm: 180,
                weight_kg: 75,
                daily_calorie_goal: 2400,
                weekly_food_budget: 60,
            },
            error: null,
        });

        const response = await request(app)
            .get("/api/profile?user_id=user-b")
            .set("Authorization", bearer);

        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body.profile).toEqual({
            id: userA.id,
            email: userA.email,
            display_name: "Rakib",
            height_cm: 180,
            weight_kg: 75,
            daily_calorie_goal: 2400,
            weekly_food_budget: 60,
        });
        expect(getUser).toHaveBeenCalledWith("test-token");
        expect(supabase.from).toHaveBeenCalledWith("profiles");
        expect(query.eq).toHaveBeenCalledWith("id", userA.id);
    });

    it("returns empty fields when the user has no profile row yet", async () => {
        query.maybeSingle.mockResolvedValue({ data: null, error: null });

        const response = await request(app).get("/api/profile").set("Authorization", bearer);

        expect(response.status).toBe(200);
        expect(response.body.profile).toMatchObject({
            id: userA.id,
            email: userA.email,
            display_name: null,
            height_cm: null,
            weight_kg: null,
            daily_calorie_goal: null,
            weekly_food_budget: null,
        });
    });

    it("returns a generic 500 without the database message", async () => {
        query.maybeSingle.mockResolvedValue({
            data: null,
            error: { message: "Sensitive db detail" },
        });

        const response = await request(app).get("/api/profile").set("Authorization", bearer);

        expect(response.status).toBe(500);
        expect(JSON.stringify(response.body)).not.toContain("Sensitive");
    });
});

describe("PUT /api/profile", () => {
    it("saves allowed fields under the verified user id, ignoring a body id", async () => {
        query.single.mockResolvedValue({
            data: { id: userA.id, display_name: "Rakib", daily_calorie_goal: 2400 },
            error: null,
        });

        const response = await request(app)
            .put("/api/profile")
            .set("Authorization", bearer)
            .send({
                id: "user-b",
                user_id: "user-b",
                display_name: "  Rakib  ",
                daily_calorie_goal: 2400,
            });

        expect(response.status).toBe(200);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(response.body.profile).toMatchObject({ id: userA.id, display_name: "Rakib" });
        expect(query.upsert).toHaveBeenCalledWith(
            expect.objectContaining({
                id: userA.id,
                display_name: "Rakib",
                daily_calorie_goal: 2400,
            })
        );
        expect(query.upsert.mock.calls[0][0]).not.toHaveProperty("user_id");
    });

    it.each([
        {},
        { unknown_field: "x" },
        { display_name: "" },
        { display_name: 123 },
        { height_cm: "180" },
        { daily_calorie_goal: 2400.5 },
        { weekly_food_budget: -1 },
        [],
    ])("rejects invalid body %# without touching the database", async (body) => {
        const response = await request(app)
            .put("/api/profile")
            .set("Authorization", bearer)
            .send(body);

        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("sanitizes malformed JSON without exposing the parser error", async () => {
        const response = await request(app)
            .put("/api/profile")
            .set("Authorization", bearer)
            .set("Content-Type", "application/json")
            .send('{"display_name":');

        expect(response.status).toBe(400);
        expect(response.body).toEqual({ error: "Invalid JSON request body." });
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).not.toHaveBeenCalled();
    });
});
