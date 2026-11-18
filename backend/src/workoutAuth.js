export function validateExerciseName(exerciseName) {
    if (typeof exerciseName !== "string" || exerciseName.trim() === "") {
        return "No exercise found.";
    }

    if (/[^A-Za-z]/.test(exerciseName)) {
        return "Exercise must contain only letters.";
    }

    return null;
}

export function validateSets(sets) {
    if (!Array.isArray(sets) || sets.length === 0) {
        return "No sets input.";
    }

    for (const [index, set] of sets.entries()) {
        if (set === null || typeof set !== "object" || Array.isArray(set)) {
            return `sets[${index}] must be an object.`;
        }

        if (!Number.isInteger(set.reps) || set.reps <= 0) {
            return "Reps must be a positive number.";
        }

        if (!Number.isFinite(set.weight) || set.weight < 0) {
            return "Weight must be a non negative number.";
        }
    }

    return null;
}
