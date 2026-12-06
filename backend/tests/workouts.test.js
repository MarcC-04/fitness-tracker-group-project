import { describe, it, expect, beforeEach, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

const testUser = {
    id: "00000000-0000-0000-0000-000000000001"
};
const workoutId = "00000000-0000-0000-0000-000000000002";
const exerciseId = "00000000-0000-0000-0000-000000000003";
const setId = "00000000-0000-0000-0000-000000000004";

// Each call creates fresh mocks so tests do not share query state.
function mockLookup(data, error = null) {
    return {
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        maybeSingle: vi.fn().mockResolvedValue({ data, error })
    };
}

function mockInsert(data, error = null) {
    return {
        insert: vi.fn().mockReturnThis(),
        select: vi.fn().mockResolvedValue({ data, error })
    };
}

function mockUpdate(data, error = null) {
    return {
        ...mockLookup(data, error),
        update: vi.fn().mockReturnThis(),
        is: vi.fn().mockReturnThis()
    };
}

describe("DELETE /api/workouts/:workoutId", () => {
    it("should delete only the verified user's workout and return an empty response", async () => {
        const query = { ...mockLookup({ id: workoutId }), delete: vi.fn().mockReturnThis() };
        supabase.from.mockReturnValue(query);
        const response = await request(app).delete(`/api/workouts/${workoutId}`)
            .set("Authorization", "Bearer test-token").send({ user_id: "another-user" });

        expect(response.status).toBe(204);
        expect(response.text).toBe("");
        expect(response.headers["cache-control"]).toBe("no-store");
        expect(supabase.from).toHaveBeenCalledExactlyOnceWith("workouts");
        expect(query.delete).toHaveBeenCalledOnce();
        expect(query.eq.mock.calls).toEqual([["id", workoutId], ["user_id", testUser.id]]);
    });

    it("should return the same 404 for a missing or another user's workout", async () => {
        supabase.from.mockReturnValue({ ...mockLookup(null), delete: vi.fn().mockReturnThis() });
        const response = await request(app).delete(`/api/workouts/${workoutId}`)
            .set("Authorization", "Bearer test-token");
        expect(response.status).toBe(404);
        expect(response.body).toEqual({ error: "Workout not found." });
    });

    it("should reject unauthenticated deletion without querying the database", async () => {
        const response = await request(app).delete(`/api/workouts/${workoutId}`);
        expect(response.status).toBe(401);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("should reject invalid workout IDs before querying the database", async () => {
        const response = await request(app).delete("/api/workouts/not-a-uuid")
            .set("Authorization", "Bearer test-token");
        expect(response.status).toBe(400);
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it.each(["returned", "thrown"])("should hide a %s database failure", async (failure) => {
        const query = { ...mockLookup(null, { message: "private database details" }), delete: vi.fn().mockReturnThis() };
        if (failure === "thrown") query.maybeSingle.mockRejectedValue(new Error("private database details"));
        supabase.from.mockReturnValue(query);
        const response = await request(app).delete(`/api/workouts/${workoutId}`)
            .set("Authorization", "Bearer test-token");
        expect(response.status).toBe(500);
        expect(response.body).toEqual({ error: "Unable to delete workout." });
    });
});

let getUser;
beforeEach(() => {
    getUser = vi.fn().mockResolvedValue({
        data: { user: testUser },
        error: null
    });
    createClient.mockReturnValue({
        auth: { getUser }
    });
});

describe("POST /api/workouts/:workoutId/exercises/:exerciseId/sets", () => {
    it("should save a set for an exercise in the user's session", async () => {
        // Set up the example row returned when the set is saved.
        const savedSet = {
            id: setId,
            workout_exercise_id: exerciseId,
            set_number: 1,
            reps: 10,
            weight: 40
        };

        // Mock finding the exercise in a workout that is still open.
        const exerciseQuery = mockLookup({
            id: exerciseId,
            workouts: { completed_at: null }
        });

        // Mock the successful database insert using the example set above.
        const setQuery = mockInsert([savedSet]);

        // Supply the lookup first and the insert second, matching the route's query order.
        supabase.from
            .mockReturnValueOnce(exerciseQuery)
            .mockReturnValueOnce(setQuery);

        // Send the set to the route. beforeEach above mocks the signed-in user
        // returned when the bearer token is checked.
        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises/${exerciseId}/sets`)
            .set("Authorization", "Bearer test-token")
            .send({
                setNumber: 1,
                reps: 10,
                weight: 40
            });

        // Check the status and the saved set returned in the response.
        expect(response.status).toBe(201);
        expect(response.body).toEqual(savedSet);

        // Check the tables used and the query for the workout's completion status.
        expect(supabase.from).toHaveBeenNthCalledWith(1, "workout_exercises");
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workout_sets");
        expect(exerciseQuery.select).toHaveBeenCalledWith(
            "id, workouts!inner(completed_at)"
        );

        // Check that the lookup filters by exercise, workout and signed-in user.
        expect(exerciseQuery.eq).toHaveBeenCalledWith("id", exerciseId);
        expect(exerciseQuery.eq).toHaveBeenCalledWith("workout_id", workoutId);
        expect(exerciseQuery.eq).toHaveBeenCalledWith("workouts.user_id", testUser.id);

        // Check the exact values passed to the database insert.
        expect(setQuery.insert).toHaveBeenCalledWith({
            workout_exercise_id: exerciseId,
            set_number: 1,
            reps: 10,
            weight: 40
        });
    });

    it("should reject a set when no matching owned exercise is found", async () => {
        const exerciseQuery = mockLookup(null);

        supabase.from.mockReturnValue(exerciseQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises/${exerciseId}/sets`)
            .set("Authorization", "Bearer test-token")
            .send({
                setNumber: 1,
                reps: 10,
                weight: 40
            });

        expect(response.status).toBe(404);
        expect(response.body).toEqual({
            error: "Exercise not found."
        });
        expect(exerciseQuery.eq).toHaveBeenCalledWith("id", exerciseId);
        expect(exerciseQuery.eq).toHaveBeenCalledWith("workout_id", workoutId);
        expect(exerciseQuery.eq).toHaveBeenCalledWith("workouts.user_id", testUser.id);
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should reject a set for a completed workout", async () => {
        const exerciseQuery = mockLookup({
            id: exerciseId,
            workouts: {
                completed_at: "2026-11-16T11:00:00Z"
            }
        });

        supabase.from.mockReturnValue(exerciseQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises/${exerciseId}/sets`)
            .set("Authorization", "Bearer test-token")
            .send({
                setNumber: 1,
                reps: 10,
                weight: 40
            });

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
            error: "Workout is already completed."
        });
        expect(exerciseQuery.eq).toHaveBeenCalledWith("id", exerciseId);
        expect(exerciseQuery.eq).toHaveBeenCalledWith("workout_id", workoutId);
        expect(exerciseQuery.eq).toHaveBeenCalledWith("workouts.user_id", testUser.id);
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });



    it("should reject a set if the workout completes after the initial lookup", async () => {
        const exerciseQuery = mockLookup({
            id: exerciseId,
            workouts: { completed_at: null }
        });
        const setQuery = mockInsert(null, {
            code: "PT409",
            message: "Workout is already completed."
        });

        supabase.from
            .mockReturnValueOnce(exerciseQuery)
            .mockReturnValueOnce(setQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises/${exerciseId}/sets`)
            .set("Authorization", "Bearer test-token")
            .send({ setNumber: 1, reps: 10, weight: 40 });

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
            error: "Workout is already completed."
        });
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workout_sets");
        expect(setQuery.insert).toHaveBeenCalledWith({
            workout_exercise_id: exerciseId,
            set_number: 1,
            reps: 10,
            weight: 40
        });
    });

    it("should reject a duplicate set number for the same exercise", async () => {
        const exerciseQuery = mockLookup({
            id: exerciseId,
            workouts: { completed_at: null }
        });

        const setQuery = mockInsert(null, { code: "23505" });

        supabase.from
            .mockReturnValueOnce(exerciseQuery)
            .mockReturnValueOnce(setQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises/${exerciseId}/sets`)
            .set("Authorization", "Bearer test-token")
            .send({
                setNumber: 1,
                reps: 10,
                weight: 40
            });

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
            error: "Set number already exists for this exercise."
        });
        expect(supabase.from).toHaveBeenNthCalledWith(1, "workout_exercises");
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workout_sets");
        expect(setQuery.insert).toHaveBeenCalledWith({
            workout_exercise_id: exerciseId,
            set_number: 1,
            reps: 10,
            weight: 40
        });
    });

    it("should return 500 when saving a set fails", async () => {
        const exerciseQuery = mockLookup({
            id: exerciseId,
            workouts: { completed_at: null }
        });

        const setQuery = mockInsert(null, { message: "Database unavailable" });

        supabase.from
            .mockReturnValueOnce(exerciseQuery)
            .mockReturnValueOnce(setQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises/${exerciseId}/sets`)
            .set("Authorization", "Bearer test-token")
            .send({
                setNumber: 1,
                reps: 10,
                weight: 40
            });

        expect(response.status).toBe(500);
        expect(response.body).toEqual({
            error: "Unable to log set."
        });
        expect(supabase.from).toHaveBeenNthCalledWith(1, "workout_exercises");
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workout_sets");
        expect(setQuery.insert).toHaveBeenCalledWith({
            workout_exercise_id: exerciseId,
            set_number: 1,
            reps: 10,
            weight: 40
        });
    });
});

describe("Workout route IDs", () => {
    it.each([
        ["post", "/api/workouts/not-a-uuid/exercises", "workoutId"],
        ["post", `/api/workouts/not-a-uuid/exercises/${exerciseId}/sets`, "workoutId"],
        ["post", `/api/workouts/${workoutId}/exercises/not-a-uuid/sets`, "exerciseId"],
        ["patch", "/api/workouts/not-a-uuid/complete", "workoutId"],
        ["get", "/api/workouts/not-a-uuid", "workoutId"]
    ])("should reject invalid IDs for %s %s", async (method, path, parameter) => {
        const response = await request(app)[method](path)
            .set("Authorization", "Bearer test-token");

        expect(response.status).toBe(400);
        expect(response.body).toEqual({
            error: `${parameter} must be a valid UUID.`
        });
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("POST /api/workouts", () => {
    it("should return 500 when starting a workout fails", async () => {
        const query = mockInsert(null, { message: "Database error" });
        supabase.from.mockReturnValue(query);
        const response = await request(app)
            .post("/api/workouts")
            .set("Authorization", "Bearer test-token")
            .send({});

        expect(response.status).toBe(500);
        expect(response.body).toEqual({
            error: "Unable to start workout."
        });
    });

    it("should start an empty workout for the authenticated user", async () => {
        const savedWorkout = {
            id: workoutId,
            user_id: testUser.id,
            started_at: "2026-11-16T10:00:00Z",
            completed_at: null
        };
        const query = mockInsert([savedWorkout]);
        supabase.from.mockReturnValue(query);
        const response = await request(app)
            .post("/api/workouts")
            .set("Authorization", "Bearer test-token")
            .send({});

        expect(response.status).toBe(201);
        expect(response.body).toEqual(savedWorkout);
        expect(supabase.from).toHaveBeenCalledWith("workouts");
        expect(query.insert).toHaveBeenCalledWith({
            user_id: testUser.id
        });
    });

    it("should reject a workout with an invalid bearer token", async () => {
        getUser.mockResolvedValue({
            data: { user: null },
            error: { code: "bad_jwt" }
        });
        const response = await request(app)
            .post("/api/workouts")
            .set("Authorization", "Bearer invalid-token")
            .send({
                exerciseId: "benchpress",
                sets: [{ reps: 10, weight: 40 }]
            });
        expect(response.status).toBe(401);
        expect(response.body).toEqual({
            error: "Invalid or expired bearer token."
        });
        expect(getUser).toHaveBeenCalledWith("invalid-token");
        expect(supabase.from).not.toHaveBeenCalled();
    });

    it("should reject a workout without a bearer token", async () => {
        const response = await request(app)
            .post("/api/workouts")
            .send({
                exerciseId: "benchpress",
                sets: [{ reps: 10, weight: 40 }]
            });
        expect(response.status).toBe(401);
        expect(response.body).toEqual({
            error: "A bearer token is required."
        });
        expect(supabase.from).not.toHaveBeenCalled();
    });
});

describe("POST /api/workouts/:workoutId/exercises", () => {
    it("should reject a workout not found for the authenticated user", async () => {
        const workoutId = "00000000-0000-0000-0000-000000000099";

        const workoutQuery = mockLookup(null);

        supabase.from.mockReturnValue(workoutQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises`)
            .set("Authorization", "Bearer test-token")
            .send({
                exerciseName: "benchpress",
                exerciseOrder: 1
            });

        expect(response.status).toBe(404);
        expect(response.body).toEqual({
            error: "Workout not found."
        });
        expect(workoutQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(workoutQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should reject adding an exercise to a completed workout", async () => {
        const workoutQuery = mockLookup({
            id: workoutId,
            completed_at: "2026-11-16T11:00:00Z"
        });

        supabase.from.mockReturnValue(workoutQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises`)
            .set("Authorization", "Bearer test-token")
            .send({
                exerciseName: "benchpress",
                exerciseOrder: 1
            });

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
            error: "Workout is already completed."
        });
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should reject an exercise if the workout completes after the initial lookup", async () => {
        const workoutQuery = mockLookup({ id: workoutId, completed_at: null });
        const exerciseQuery = mockInsert(null, {
            code: "PT409",
            message: "Workout is already completed."
        });

        supabase.from
            .mockReturnValueOnce(workoutQuery)
            .mockReturnValueOnce(exerciseQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises`)
            .set("Authorization", "Bearer test-token")
            .send({ exerciseName: "benchpress", exerciseOrder: 1 });

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
            error: "Workout is already completed."
        });
        expect(workoutQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workout_exercises");
        expect(exerciseQuery.insert).toHaveBeenCalledWith({
            workout_id: workoutId,
            exercise_name: "BENCHPRESS",
            exercise_order: 1
        });
    });

    it("should reject a duplicate exercise order within the workout", async () => {
        const workoutQuery = mockLookup({ id: workoutId, completed_at: null });
        const exerciseQuery = mockInsert(null, { code: "23505" });

        supabase.from
            .mockReturnValueOnce(workoutQuery)
            .mockReturnValueOnce(exerciseQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises`)
            .set("Authorization", "Bearer test-token")
            .send({ exerciseName: "benchpress", exerciseOrder: 1 });

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
            error: "Exercise order already exists for this workout."
        });
        expect(workoutQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(workoutQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workout_exercises");
        expect(exerciseQuery.insert).toHaveBeenCalledWith({
            workout_id: workoutId,
            exercise_name: "BENCHPRESS",
            exercise_order: 1
        });
    });

    it("should convert the exercise name to capital letters", async () => {
        const savedExercise = {
            id: exerciseId,
            workout_id: workoutId,
            exercise_name: "BENCHPRESS",
            exercise_order: 1
        };

        const workoutQuery = mockLookup({ id: workoutId, completed_at: null });

        const exerciseQuery = mockInsert([savedExercise]);

        supabase.from
            .mockReturnValueOnce(workoutQuery)
            .mockReturnValueOnce(exerciseQuery);

        const response = await request(app)
            .post(`/api/workouts/${workoutId}/exercises`)
            .set("Authorization", "Bearer test-token")
            .send({
                exerciseName: "benchpress",
                exerciseOrder: 1
            });

        expect(response.status).toBe(201);
        expect(response.body).toEqual(savedExercise);
        expect(supabase.from).toHaveBeenNthCalledWith(1, "workouts");
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workout_exercises");
        expect(workoutQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(workoutQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(exerciseQuery.insert).toHaveBeenCalledWith({
            workout_id: workoutId,
            exercise_name: "BENCHPRESS",
            exercise_order: 1
        });
    });
});

describe("PATCH /api/workouts/:workoutId/complete", () => {
    it("should reject completing a workout not found for the authenticated user", async () => {
        const lookupQuery = mockLookup(null);

        supabase.from.mockReturnValue(lookupQuery);

        const response = await request(app)
            .patch(`/api/workouts/${workoutId}/complete`)
            .set("Authorization", "Bearer test-token")
            .send({});

        expect(response.status).toBe(404);
        expect(response.body).toEqual({
            error: "Workout not found."
        });
        expect(lookupQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(lookupQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should reject completing an already completed workout", async () => {
        const lookupQuery = mockLookup({
            id: workoutId,
            completed_at: "2026-11-16T11:00:00Z"
        });

        supabase.from.mockReturnValue(lookupQuery);

        const response = await request(app)
            .patch(`/api/workouts/${workoutId}/complete`)
            .set("Authorization", "Bearer test-token")
            .send({});

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
            error: "Workout is already completed."
        });
        expect(lookupQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(lookupQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should return 500 when completing a workout fails", async () => {
        const lookupQuery = mockLookup({ id: workoutId, completed_at: null });

        const updateQuery = mockUpdate(null, { message: "Database unavailable" });

        supabase.from
            .mockReturnValueOnce(lookupQuery)
            .mockReturnValueOnce(updateQuery);

        const response = await request(app)
            .patch(`/api/workouts/${workoutId}/complete`)
            .set("Authorization", "Bearer test-token")
            .send({});

        expect(response.status).toBe(500);
        expect(response.body).toEqual({
            error: "Unable to complete workout."
        });
        expect(supabase.from).toHaveBeenNthCalledWith(1, "workouts");
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workouts");
        expect(lookupQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(lookupQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(updateQuery.update).toHaveBeenCalledWith({
            completed_at: expect.any(String)
        });
        expect(updateQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(updateQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(updateQuery.is).toHaveBeenCalledWith("completed_at", null);
    });

    it("should complete a workout owned by the authenticated user", async () => {
        const completedWorkout = {
            id: workoutId,
            user_id: testUser.id,
            started_at: "2026-11-16T10:00:00Z",
            completed_at: "2026-11-16T11:00:00Z"
        };

        const lookupQuery = mockLookup({ id: workoutId, completed_at: null });

        const updateQuery = mockUpdate(completedWorkout);

        supabase.from
            .mockReturnValueOnce(lookupQuery)
            .mockReturnValueOnce(updateQuery);

        const response = await request(app)
            .patch(`/api/workouts/${workoutId}/complete`)
            .set("Authorization", "Bearer test-token")
            .send({});

        expect(response.status).toBe(200);
        expect(response.body).toEqual(completedWorkout);
        expect(supabase.from).toHaveBeenNthCalledWith(1, "workouts");
        expect(supabase.from).toHaveBeenNthCalledWith(2, "workouts");
        expect(lookupQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(lookupQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(updateQuery.update).toHaveBeenCalledWith({
            completed_at: expect.any(String)
        });
        expect(updateQuery.eq).toHaveBeenCalledWith("id", workoutId);
        expect(updateQuery.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(updateQuery.is).toHaveBeenCalledWith("completed_at", null);
    });
});

describe("GET /api/workouts/:workoutId", () => {
    it.each([
        { databaseError: null, status: 404, message: "Workout not found." },
        {
            databaseError: { message: "Database unavailable" },
            status: 500,
            message: "Unable to retrieve workout."
        }
    ])("should return $status when retrieval finds no owned workout or fails", async ({ databaseError, status, message }) => {
        const query = mockLookup(null, databaseError);
        supabase.from.mockReturnValue(query);

        const response = await request(app)
            .get(`/api/workouts/${workoutId}`)
            .set("Authorization", "Bearer test-token");

        expect(response.status).toBe(status);
        expect(response.body).toEqual({ error: message });
        expect(query.eq).toHaveBeenCalledWith("id", workoutId);
        expect(query.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(supabase.from).toHaveBeenCalledTimes(1);
    });

    it("should return the user's workout with its exercises and sets", async () => {
        const savedWorkout = {
            id: workoutId,
            started_at: "2026-11-16T10:00:00Z",
            completed_at: null,
            workout_exercises: [
                {
                    id: exerciseId,
                    exercise_name: "BENCHPRESS",
                    exercise_order: 1,
                    workout_sets: [
                        {
                            id: setId,
                            set_number: 1,
                            reps: 10,
                            weight: 40
                        }
                    ]
                }
            ]
        };

        const query = mockLookup(savedWorkout);

        supabase.from.mockReturnValue(query);

        const response = await request(app)
            .get(`/api/workouts/${workoutId}`)
            .set("Authorization", "Bearer test-token");

        expect(response.status).toBe(200);
        expect(response.body).toEqual(savedWorkout);
        expect(supabase.from).toHaveBeenCalledWith("workouts");
        expect(query.eq).toHaveBeenCalledWith("id", workoutId);
        expect(query.eq).toHaveBeenCalledWith("user_id", testUser.id);
        expect(query.select).toHaveBeenCalledWith(
            expect.stringContaining("workout_exercises")
        );
        expect(query.select).toHaveBeenCalledWith(
            expect.stringContaining("workout_sets")
        );
    });

    it("keeps the session's template name while excluding ownership and private columns", async () => {
        const savedWorkout = { id: workoutId, started_at: "2026-12-06T14:30:39Z", completed_at: null,
            template_name: "Push Day", workout_exercises: [] };
        supabase.from.mockReturnValue(mockLookup({ ...savedWorkout, user_id: testUser.id, internal_note: "private" }));
        const response = await request(app).get(`/api/workouts/${workoutId}`).set("Authorization", "Bearer test-token");
        expect(response.status).toBe(200);
        expect(response.body).toEqual(savedWorkout);
    });
});
