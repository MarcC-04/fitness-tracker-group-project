import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

const userId = "00000000-0000-0000-0000-000000000001";
const workoutId = "00000000-0000-0000-0000-000000000002";
const exerciseId = "00000000-0000-0000-0000-000000000003";
const setId = "00000000-0000-0000-0000-000000000004";
const exercisePath = `/api/workouts/${workoutId}/exercises/${exerciseId}`;
const setPath = `${exercisePath}/sets/${setId}`;
let getUser;

function query(data, error = null) {
    return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        update: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data, error })
    };
}

function patch(path, body) {
    return request(app).patch(path)
        .set("Authorization", "Bearer test-token")
        .send(body);
}

beforeEach(() => {
    getUser = vi.fn().mockResolvedValue({ data: { user: { id: userId } }, error: null });
    createClient.mockReturnValue({ auth: { getUser } });
});

const endpoints = [
    {
        label: "Rename an exercise", path: exercisePath, body: { exerciseName: "squat" },
        table: "workout_exercises", changes: { exercise_name: "SQUAT" },
        saved: { id: exerciseId, workout_id: workoutId, exercise_name: "SQUAT", exercise_order: 1 },
        notFound: "Exercise not found.", failed: "Unable to update exercise."
    },
    {
        label: "Edit a set", path: setPath, body: { reps: 8, weight: 45 },
        table: "workout_sets", changes: { reps: 8, weight: 45 },
        saved: { id: setId, workout_exercise_id: exerciseId, set_number: 1, reps: 8, weight: 45 },
        notFound: "Set not found.", failed: "Unable to update set."
    }
];

describe.each(endpoints)("$label", (endpoint) => {
    it.each([null, "2026-11-23T10:00:00Z"])("should edit when completed_at is %s", async (completed_at) => {
        const lookup = query({ id: exerciseId, workouts: { completed_at } });
        const update = query(endpoint.saved);
        supabase.from.mockReturnValueOnce(lookup).mockReturnValueOnce(update);

        const response = await patch(endpoint.path, endpoint.body);

        expect(response.status).toBe(200);
        expect(response.body).toEqual(endpoint.saved);
        expect(response.headers["cache-control"]).toBe("no-store");
        // Check ownership before writing; only the editable fields reach UPDATE.
        expect(supabase.from).toHaveBeenNthCalledWith(1, "workout_exercises");
        expect(lookup.select).toHaveBeenCalledWith("id, workouts!inner(completed_at)");
        expect(lookup.eq.mock.calls).toEqual([
            ["id", exerciseId], ["workout_id", workoutId], ["workouts.user_id", userId]
        ]);
        expect(supabase.from).toHaveBeenNthCalledWith(2, endpoint.table);
        expect(update.update).toHaveBeenCalledWith(endpoint.changes);
        expect(update.eq.mock.calls).toEqual(endpoint.table === "workout_sets"
            ? [["id", setId], ["workout_exercise_id", exerciseId]]
            : [["id", exerciseId], ["workout_id", workoutId]]);
    });

    it("should reject missing authentication before accessing the database", async () => {
        const response = await request(app).patch(endpoint.path).send(endpoint.body);
        expect(response.status).toBe(401);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("should reject an invalid token before accessing the database", async () => {
        getUser.mockResolvedValue({ data: null, error: { code: "bad_jwt" } });
        const response = await patch(endpoint.path, endpoint.body);
        expect(response.status).toBe(401);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("should reject an exercise outside the user's workout without updating it", async () => {
        supabase.from.mockReturnValue(query(null));
        const response = await patch(endpoint.path, endpoint.body);
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Exercise not found." });
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should return 404 when no matching row is updated", async () => {
        supabase.from.mockReturnValueOnce(query({ id: exerciseId })).mockReturnValueOnce(query(null));
        const response = await patch(endpoint.path, endpoint.body);
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: endpoint.notFound });
    });

    it("should handle a failed ownership lookup without updating", async () => {
        supabase.from.mockReturnValue(query(null, { message: "Private database diagnostic" }));
        const response = await patch(endpoint.path, endpoint.body);
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: endpoint.failed });
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should handle a failed update without exposing database details", async () => {
        supabase.from.mockReturnValueOnce(query({ id: exerciseId }))
            .mockReturnValueOnce(query(null, { message: "Private database diagnostic" }));
        const response = await patch(endpoint.path, endpoint.body);
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: endpoint.failed });
    });
});

describe("Workout edit validation", () => {
    it.each([
        [exercisePath, {}], [exercisePath, []],
        [exercisePath, { exerciseName: "Bench Press" }],
        [exercisePath, { exerciseName: "Squat2" }],
        [exercisePath, { exerciseName: null }],
        [exercisePath, { exerciseName: "squat", workout_id: workoutId }],
        [setPath, {}], [setPath, []],
        [setPath, { reps: 0 }], [setPath, { reps: 1.5 }],
        [setPath, { reps: "8" }], [setPath, { reps: null }],
        [setPath, { reps: 2147483648 }],
        [setPath, { weight: -1 }], [setPath, { weight: "45" }], [setPath, { weight: null }],
        [setPath, { weight: 45, workout_exercise_id: exerciseId }],
        [setPath, { setNumber: 2 }]
    ])("should reject invalid edit body %# before database access", async (path, body) => {
        const response = await patch(path, body);
        expect(response.status).toBe(400);
        expect(response.body.error).toEqual(expect.any(String));
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each([
        [exercisePath.replace(workoutId, "invalid"), { exerciseName: "squat" }],
        [exercisePath.replace(exerciseId, "invalid"), { exerciseName: "squat" }],
        [setPath.replace(setId, "invalid"), { weight: 45 }]
    ])("should reject malformed edit IDs %#", async (path, body) => {
        const response = await patch(path, body);
        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each([{ reps: 8 }, { weight: 0 }, { weight: 42.5 }])("should update only the supplied set fields: %j", async (changes) => {
        const saved = { id: setId, workout_exercise_id: exerciseId, set_number: 1, reps: 10, weight: 40, ...changes };
        const update = query(saved);
        supabase.from.mockReturnValueOnce(query({ id: exerciseId })).mockReturnValueOnce(update);
        const response = await patch(setPath, changes);
        expect(response.status).toBe(200);
        expect(response.body).toEqual(saved);
        expect(update.update).toHaveBeenCalledWith(changes);
    });

    it.each([
        [`/api/workouts/${workoutId}/exercises`, { exerciseName: "squat", exerciseOrder: 2147483648 }],
        [`${exercisePath}/sets`, { setNumber: 2147483648, reps: 10, weight: 40 }],
        [`${exercisePath}/sets`, { setNumber: 1, reps: 2147483648, weight: 40 }]
    ])("should reject values exceeding the database integer range on creation %#", async (path, body) => {
        const response = await request(app).post(path).set("Authorization", "Bearer test-token").send(body);
        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });
});
