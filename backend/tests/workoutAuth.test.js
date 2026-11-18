import { describe, it, expect } from "vitest";
import { validateExerciseName, validateSets } from "../src/workoutAuth.js";

describe("validateExerciseName", () => {
    it("should reject a missing name", () => {
        expect(validateExerciseName(undefined))
            .toBe("No exercise found.");
    });

    it.each(["bench press", "benchpress2", "bench-press"])(
        "should reject non-letter characters in %s",
        (name) => {
            expect(validateExerciseName(name))
                .toBe("Exercise must contain only letters.");
        }
    );

    it("should accept a valid name", () => {
        expect(validateExerciseName("benchpress")).toBeNull();
    });
});

describe("validateSets", () => {
    it("should reject empty sets", () => {
        expect(validateSets([])).toBe("No sets input.");
    });

    it("should reject negative weight", () => {
        expect(validateSets([{ reps: 10, weight: -5 }]))
            .toBe("Weight must be a non negative number.");
    });

    it("should reject zero reps", () => {
        expect(validateSets([{ reps: 0, weight: 40 }]))
            .toBe("Reps must be a positive number.");
    });

    it("should reject invalid reps in the second set", () => {
        expect(validateSets([
            { reps: 10, weight: 40 },
            { reps: 0, weight: 40 }
        ])).toBe("Reps must be a positive number.");
    });

    it("should accept multiple valid sets", () => {
        expect(validateSets([
            { reps: 10, weight: 40 },
            { reps: 8, weight: 50 }
        ])).toBeNull();
    });
});
