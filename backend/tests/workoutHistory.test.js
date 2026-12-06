import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

const userA = { id: "00000000-0000-0000-0000-000000000001" };
const userB = { id: "00000000-0000-0000-0000-000000000002" };
const bearer = "Bearer history-token";
let getUser;

function historyQuery(data = [], error = null) {
    return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockResolvedValue({ data, error }),
    };
}

beforeEach(() => {
    getUser = vi.fn().mockResolvedValue({ data: { user: userA }, error: null });
    createClient.mockReturnValue({ auth: { getUser } });
});

describe("GET /api/workouts", () => {
    it("returns only session summary columns for the verified user", async () => {
        const workouts = [{
            id: "00000000-0000-0000-0000-000000000010",
            started_at: "2026-11-20T12:00:00Z",
            completed_at: null,
        }];
        const query = historyQuery(workouts);
        supabase.from.mockReturnValue(query);

        const response = await request(app).get("/api/workouts").set("Authorization", bearer);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ workouts });
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(getUser).toHaveBeenCalledWith("history-token");
        expect(supabase.from).toHaveBeenCalledExactlyOnceWith("workouts");
        expect(query.select).toHaveBeenCalledExactlyOnceWith("*");
        expect(query.eq).toHaveBeenCalledExactlyOnceWith("user_id", userA.id);
    });

    it("returns the saved template name without exposing other row fields", async () => {
        const summary = {
            id: "00000000-0000-0000-0000-000000000010",
            started_at: "2026-12-06T14:30:39Z", completed_at: null, template_name: "Push Day",
        };
        supabase.from.mockReturnValue(historyQuery([{ ...summary, user_id: userA.id, internal_note: "private" }]));
        const response = await request(app).get("/api/workouts").set("Authorization", bearer);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ workouts: [summary] });
    });

    it("returns an empty array when the user has no workouts", async () => {
        supabase.from.mockReturnValue(historyQuery([]));
        const response = await request(app).get("/api/workouts").set("Authorization", bearer);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ workouts: [] });
    });

    it("requests newest-first ordering from the database and preserves that result order", async () => {
        const workouts = [
            { id: "00000000-0000-0000-0000-000000000010", started_at: "2026-11-20T12:00:00Z", completed_at: null },
            { id: "00000000-0000-0000-0000-000000000020", started_at: "2026-11-19T12:00:00Z", completed_at: "2026-11-19T13:00:00Z" },
        ];
        const query = historyQuery(workouts);
        supabase.from.mockReturnValue(query);
        const response = await request(app).get("/api/workouts").set("Authorization", bearer);
        expect(response.status).toBe(200);
        expect(query.order).toHaveBeenNthCalledWith(1, "started_at", { ascending: false });
        expect(response.body.workouts).toEqual(workouts);
    });

    it("uses descending unique IDs to break identical start timestamps deterministically", async () => {
        const started_at = "2026-11-20T12:00:00Z";
        const workouts = [
            { id: "00000000-0000-0000-0000-000000000020", started_at, completed_at: null },
            { id: "00000000-0000-0000-0000-000000000010", started_at, completed_at: null },
        ];
        const query = historyQuery(workouts);
        supabase.from.mockReturnValue(query);
        const response = await request(app).get("/api/workouts").set("Authorization", bearer);
        expect(response.status).toBe(200);
        expect(query.order.mock.calls).toEqual([
            ["started_at", { ascending: false }],
            ["id", { ascending: false }],
        ]);
        expect(response.body.workouts).toEqual(workouts);
    });

    it("keeps the limit fixed at 50 and ignores client-supplied ownership and limit overrides", async () => {
        const query = historyQuery([]);
        supabase.from.mockReturnValue(query);
        const response = await request(app)
            .get("/api/workouts?user_id=" + userB.id + "&limit=1000")
            .set("Authorization", bearer)
            .send({ user_id: userB.id });

        expect(response.status).toBe(200);
        expect(query.eq).toHaveBeenCalledExactlyOnceWith("user_id", userA.id);
        expect(query.limit).toHaveBeenCalledExactlyOnceWith(50);
    });

    it("keeps concurrent users' history queries isolated", async () => {
        getUser.mockImplementation(async (token) => ({
            data: { user: token === "token-a" ? userA : userB }, error: null,
        }));
        const queries = [];
        supabase.from.mockImplementation(() => {
            const query = historyQuery([]);
            queries.push(query);
            return query;
        });

        const responses = await Promise.all([
            request(app).get("/api/workouts?user_id=" + userB.id).set("Authorization", "Bearer token-a"),
            request(app).get("/api/workouts?user_id=" + userA.id).set("Authorization", "Bearer token-b"),
        ]);
        expect(responses.map((response) => response.status)).toEqual([200, 200]);
        expect(queries).toHaveLength(2);
        expect(queries.map((query) => query.eq.mock.calls[0])).toEqual(
            expect.arrayContaining([["user_id", userA.id], ["user_id", userB.id]])
        );
        for (const query of queries) expect(query.eq).toHaveBeenCalledTimes(1);
    });

    it.each([undefined, "Basic invalid", "Bearer invalid-token", "Bearer expired-token"])(
        "rejects missing, malformed or invalid credentials: %s", async (authorization) => {
            getUser.mockResolvedValue({
                data: { user: null },
                error: { code: authorization === "Bearer expired-token" ? "session_expired" : "bad_jwt" },
            });
            let call = request(app).get("/api/workouts");
            if (authorization) call = call.set("Authorization", authorization);
            const response = await call;
            expect(response.status).toBe(401);
            expect(response.headers["www-authenticate"]).toBe("Bearer");
            expect(response.headers["content-type"]).toMatch(/json/);
            expect(supabase.from).not.toHaveBeenCalled();
        }
    );

    it.each(["returned error", "rejected query", "thrown query"])(
        "returns a generic JSON 500 for a %s", async (failure) => {
            const query = historyQuery(null, { message: "Sensitive database detail" });
            if (failure === "thrown query") {
                supabase.from.mockImplementation(() => { throw new Error("Sensitive database detail"); });
            } else {
                if (failure === "rejected query") query.limit.mockRejectedValue(new Error("Sensitive database detail"));
                supabase.from.mockReturnValue(query);
            }
            const response = await request(app).get("/api/workouts").set("Authorization", bearer);
            expect(response.status).toBe(500);
            expect(response.headers["content-type"]).toMatch(/json/);
            expect(response.headers["cache-control"]).toBe("no-store");
            expect(response.body).toEqual({ error: "Unable to retrieve workout history." });
        }
    );

    it("leaves the existing workout detail route and its unwrapped response intact", async () => {
        const workoutId = "00000000-0000-0000-0000-000000000010";
        const workout = {
            id: workoutId, started_at: "2026-11-20T12:00:00Z", completed_at: null,
            workout_exercises: [],
        };
        const query = {
            select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: workout, error: null }),
        };
        supabase.from.mockReturnValue(query);
        const response = await request(app).get("/api/workouts/" + workoutId).set("Authorization", bearer);
        expect(response.status).toBe(200);
        expect(response.body).toEqual(workout);
        expect(query.eq).toHaveBeenCalledWith("id", workoutId);
        expect(query.eq).toHaveBeenCalledWith("user_id", userA.id);
        expect(query.select).toHaveBeenCalledWith(expect.stringContaining("workout_exercises"));
    });
});
