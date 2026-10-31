import { describe, it, expect } from "vitest";
import request from "supertest";
import app from "../src/app.js";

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
        })
    })
    it("Should accept workout data", async () => {
        const response = await request(app)
        .post("/api/workouts")
        .send({
            exerciseId: "benchpress",
            sets: [
                { reps: 10, weight: 40 }
            ]
        });
        expect(response.status).toBe(200);
        expect(response.body).toEqual({
            message: "Workout Saved."
        });
    });
});