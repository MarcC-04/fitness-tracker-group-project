import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

const userA = "00000000-0000-0000-0000-000000000001";
const userB = "00000000-0000-0000-0000-000000000002";
const workoutId = "00000000-0000-0000-0000-000000000003";
const templateId = "00000000-0000-0000-0000-000000000004";
const newWorkoutId = "00000000-0000-0000-0000-000000000005";
const base = "/api/workout-templates";
const plan = [{ exercise_name: "BENCHPRESS", exercise_order: 1,
    target_sets: [{ set_number: 1, reps: 10, weight: 40 }] }];
const template = { id: templateId, name: "Push Day", exercises: plan, created_at: "2026-11-23T10:00:00Z" };
const source = { workout_exercises: [{ ...plan[0], id: "old-exercise",
    workout_sets: [{ id: "old-set", ...plan[0].target_sets[0] }] }] };

function query(data, error = null) {
    return {
        select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
        insert: vi.fn().mockReturnThis(), delete: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data, error }),
        single: vi.fn().mockResolvedValue({ data, error }),
        range: vi.fn().mockResolvedValue({ data, error })
    };
}

function call(method, path, body, token = "token-a") {
    const pending = request(app)[method](path);
    if (token) pending.set("Authorization", `Bearer ${token}`);
    if (body !== undefined) pending.send(body);
    return pending;
}

beforeEach(() => {
    createClient.mockReturnValue({ auth: { getUser: vi.fn(async (token) => (
        ["token-a", "token-b"].includes(token)
            ? { data: { user: { id: token === "token-a" ? userA : userB } }, error: null }
            : { data: null, error: { code: "bad_jwt" } }
    )) } });
});

const endpoints = [
    { method: "post", path: base, body: { name: "Push Day", workoutId }, failed: "Unable to save template." },
    { method: "get", path: base, failed: "Unable to retrieve templates." },
    { method: "get", path: `${base}/${templateId}`, failed: "Unable to retrieve template." },
    { method: "post", path: `${base}/${templateId}/start`, body: {}, failed: "Unable to start workout from template." },
    { method: "delete", path: `${base}/${templateId}`, failed: "Unable to delete template." }
];

describe.each(endpoints)("$method $path", (endpoint) => {
    it.each([undefined, "invalid-token"])("should reject unauthenticated access: %s", async (token) => {
        // null explicitly omits the header; undefined would use call's default.
        const response = await call(endpoint.method, endpoint.path, endpoint.body, token ?? null);
        expect(response.status).toBe(401);
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).not.toHaveBeenCalled();
        expect(supabase.rpc).not.toHaveBeenCalled();
    });

    it("should sanitize database errors", async () => {
        const error = { message: "Private database diagnostic" };
        supabase.from.mockReturnValue(query(null, error));
        supabase.rpc.mockResolvedValue({ data: null, error });
        const response = await call(endpoint.method, endpoint.path, endpoint.body);
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: endpoint.failed });
        expect(response.headers["cache-control"]).toBe("no-store");
    });
});

describe("Saving a template", () => {
    it("should save an owned workout snapshot, trim its name and strip old record IDs", async () => {
        const lookup = query(source), insert = query(template);
        supabase.from.mockReturnValueOnce(lookup).mockReturnValueOnce(insert);
        const response = await call("post", base, { name: " Push Day ", workoutId });
        expect(response.status).toBe(201);
        expect(response.body).toEqual(template);
        expect(lookup.eq.mock.calls).toEqual([["id", workoutId], ["user_id", userA]]);
        expect(lookup.select).toHaveBeenCalledWith(expect.stringContaining("target_sets"));
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workout_templates");
        expect(insert.insert).toHaveBeenCalledWith({ user_id: userA, name: "Push Day", exercises: plan });
    });

    it("should preserve saved targets when no sets have been performed", async () => {
        const lookup = query({ workout_exercises: [{ ...plan[0], workout_sets: [] }] });
        const insert = query(template);
        supabase.from.mockReturnValueOnce(lookup).mockReturnValueOnce(insert);
        expect((await call("post", base, { name: "Push Day", workoutId })).status).toBe(201);
        expect(insert.insert.mock.calls[0][0].exercises).toEqual(plan);
    });

    it("should sort exercises and set targets by their positions", async () => {
        const exercises = [
            { exercise_name: "SQUAT", exercise_order: 2, target_sets: [], workout_sets: [] },
            { ...source.workout_exercises[0], workout_sets: [
                { set_number: 2, reps: 8, weight: 45 }, { set_number: 1, reps: 10, weight: 40 }
            ] }
        ];
        const insert = query(template);
        supabase.from.mockReturnValueOnce(query({ workout_exercises: exercises })).mockReturnValueOnce(insert);
        expect((await call("post", base, { name: "Push Day", workoutId })).status).toBe(201);
        const savedPlan = insert.insert.mock.calls[0][0].exercises;
        expect(savedPlan.map((item) => item.exercise_order)).toEqual([1, 2]);
        expect(savedPlan[0].target_sets.map((item) => item.set_number)).toEqual([1, 2]);
    });

    it("should refuse a missing or another user's workout without saving a template", async () => {
        supabase.from.mockReturnValue(query(null));
        const response = await call("post", base, { name: "Push Day", workoutId });
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Workout not found." });
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should refuse an empty workout", async () => {
        supabase.from.mockReturnValue(query({ workout_exercises: [] }));
        const response = await call("post", base, { name: "Push Day", workoutId });
        expect(response.status).toBe(400);
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should handle an insert failure after a successful lookup", async () => {
        supabase.from.mockReturnValueOnce(query(source)).mockReturnValueOnce(query(null, { message: "Private detail" }));
        const response = await call("post", base, { name: "Push Day", workoutId });
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "Unable to save template." });
    });

    it.each([
        undefined, [], {}, { name: "", workoutId }, { name: "   ", workoutId },
        { name: "a".repeat(101), workoutId }, { name: 123, workoutId },
        { name: "Push Day", workoutId: "invalid" }, { name: "Push Day", workoutId, user_id: userB }
    ])("should reject invalid template input %# before database access", async (body) => {
        expect((await call("post", base, body)).status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("Viewing and deleting private templates", () => {
    it("should list only the signed-in user's templates in stable newest-first pages", async () => {
        const summary = { id: templateId, name: template.name, created_at: template.created_at };
        const lookup = query([summary]);
        supabase.from.mockReturnValue(lookup);
        const response = await call("get", `${base}?offset=50&user_id=${userB}`);
        expect(response.status).toBe(200);
        expect(response.body).toEqual({ templates: [summary], offset: 50, limit: 50 });
        expect(lookup.select).toHaveBeenCalledWith("id, name, created_at");
        expect(lookup.eq).toHaveBeenCalledExactlyOnceWith("user_id", userA);
        expect(lookup.order.mock.calls).toEqual([
            ["created_at", { ascending: false }], ["id", { ascending: false }]
        ]);
        expect(lookup.range).toHaveBeenCalledWith(50, 99);
    });

    it("should return an empty first page when no templates are saved", async () => {
        supabase.from.mockReturnValue(query([]));
        const response = await call("get", base);
        expect(response.body).toEqual({ templates: [], offset: 0, limit: 50 });
    });

    it.each(["-1", "abc", "1.5", "2147483598", "9007199254740992"])("should reject invalid offset %s", async (offset) => {
        expect((await call("get", `${base}?offset=${offset}`)).status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each(["get", "delete"])("should scope %s to the verified user despite forged query ownership", async (method) => {
        const lookup = query(template);
        supabase.from.mockReturnValue(lookup);
        const response = await call(method, `${base}/${templateId}?user_id=${userA}`, undefined, "token-b");
        expect(response.status).toBe(method === "get" ? 200 : 204);
        expect(lookup.eq.mock.calls).toEqual([["id", templateId], ["user_id", userB]]);
        if (method === "get") expect(response.body).toEqual(template);
        else {
            expect(response.text).toBe("");
            expect(lookup.delete).toHaveBeenCalledOnce();
            // Deletion touches the template table only, preserving workout history.
            expect(supabase.from).toHaveBeenCalledExactlyOnceWith("workout_templates");
        }
    });

    it.each(["get", "delete"])("should return 404 for a missing or other user's template on %s", async (method) => {
        supabase.from.mockReturnValue(query(null));
        const response = await call(method, `${base}/${templateId}`);
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Template not found." });
    });

    it.each(["get", "delete", "post"])("should reject invalid template IDs for %s", async (method) => {
        const path = `${base}/invalid${method === "post" ? "/start" : ""}`;
        expect((await call(method, path, method === "post" ? {} : undefined)).status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
        expect(supabase.rpc).not.toHaveBeenCalled();
    });
});

describe("Starting a workout from a template", () => {
    it("should pass verified ownership to one atomic database operation", async () => {
        const workout = { id: newWorkoutId, user_id: userA, started_at: template.created_at, completed_at: null, template_name: "Push Day" };
        supabase.rpc.mockResolvedValue({ data: workout, error: null });
        const response = await call("post", `${base}/${templateId}/start`, {});
        expect(response.status).toBe(201);
        expect(response.body).toEqual(workout);
        expect(supabase.rpc).toHaveBeenCalledExactlyOnceWith("start_workout_from_template", {
            p_template_id: templateId, p_user_id: userA
        });
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("should return 404 when the database finds no owned template", async () => {
        supabase.rpc.mockResolvedValue({ data: null, error: { code: "PT404", message: "Template not found." } });
        const response = await call("post", `${base}/${templateId}/start`, {});
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Template not found." });
    });

    it("should use the second account's verified user ID", async () => {
        supabase.rpc.mockResolvedValue({ data: { id: newWorkoutId }, error: null });
        expect((await call("post", `${base}/${templateId}/start?user_id=${userA}`, {}, "token-b")).status).toBe(201);
        expect(supabase.rpc).toHaveBeenCalledWith("start_workout_from_template", {
            p_template_id: templateId, p_user_id: userB
        });
    });

    it("should refuse client-supplied ownership before invoking the function", async () => {
        const response = await call("post", `${base}/${templateId}/start`, { user_id: userB });
        expect(response.status).toBe(400);
        expect(supabase.rpc).not.toHaveBeenCalled();
    });
});

it("should return JSON for malformed template request bodies", async () => {
    const response = await request(app).post(base).set("Content-Type", "application/json").send("{invalid");
    expect(response.status).toBe(400);
    expect(response.body).toEqual({ error: "Invalid JSON request body." });
});
