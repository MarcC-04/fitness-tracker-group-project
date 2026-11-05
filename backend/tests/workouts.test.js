import { describe, it, expect } from "vitest";
import request from "supertest";
import app from "../src/app.js";
import { supabase } from "../src/supabase.js";

describe("POST /api/workouts", () => {

    it("Should reject a workout without an exerciseId", async () => {
        const response = await request(app)
        .post("/api/workouts")
        .send({
            sets: [{ reps: 10, weight: 40}]
        });
        expect(response.status).toBe(400);
        expect(response.body).toEqual({
            error: "No exercise found."
        });
    });
    it("should reject an exercise name with whitespace", async () => {
        const response = await request(app)
        .post("/api/workouts")
        .send({
            exerciseId: " bench press",
            sets: [{ reps: 10, weight: 40}]
        });
        expect(response.status).toBe(400);
        expect(response.body).toEqual({
            error: "Exercise must contain only letters"
        });
    });
    it.each(["benchpress2", "bench-press"])(
    "should reject non-letter characters",
    async (exerciseId) => {
        const response = await request(app)
            .post("/api/workouts")
            .send({
                exerciseId,
                sets: [{ reps: 10, weight: 40 }]
            });

        expect(response.status).toBe(400);
        expect(response.body).toEqual({
            error: "Exercise must contain only letters"
        });
    });
    it("Should reject a negative weight", async () => {
            const response = await request(app)
            .post("/api/workouts")
            .send({
                exerciseId: "benchpress",
                sets:[{reps : 10, weight: -5}]
            })
            expect(response.status).toBe(400);
            expect(response.body).toEqual({
                error: "Weight must be a non negative number."
            });
        });
    it("Should reject zero reps", async () => {
        const response = await request(app)
        .post("/api/workouts")
        .send({
            exerciseId: "benchpress",
            sets: [{ reps: 0, weight: 40}]
        });
        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          error:  "Reps must be a positive number."
        });
    });
    it("should reject invalid reps in second set", async () => {
    const response = await request(app)
        .post("/api/workouts")
        .send({
            exerciseId: "benchpress",
            sets: [
                { reps: 10, weight: 40 },
                { reps: 0, weight: 45 }
            ]
        });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
        error: "Reps must be a positive number."
    });
});
it("should reject empty sets", async () => {
    const response = await request(app)
        .post("/api/workouts")
        .send({
            exerciseId: "benchpress",
            sets: []
        });

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
        error: "No sets input."
    });
});
    it("Should accept workout data", async () => {
        const response = await request(app)
        .post("/api/workouts")
        .send({
            exerciseId: "benchpress",
            sets: [
    { reps: 10, weight: 40 },
    { reps: 8, weight: 45 }
]
        });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            message: "Workout Saved." , 
            exerciseId: "BENCHPRESS"
        });
    });
});