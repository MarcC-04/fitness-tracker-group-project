export function isUuid(value) {
    return typeof value === "string" && value.length === 36 &&
        /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
}

export function validateExerciseName(exerciseName) {
    if (typeof exerciseName !== "string" || exerciseName.trim() === "") {
        return "No exercise found.";
    }

    if (/[^A-Za-z]/.test(exerciseName)) {
        return "Exercise must contain only letters.";
    }

    return null;
}

// Match the positive values supported by PostgreSQL's integer columns.
export function isPositiveInteger(value) {
    return Number.isInteger(value) && value > 0 && value <= 2147483647;
}

function validateSetValues(set, partial = false) {
    if ((!partial || Object.hasOwn(set, "reps")) && !isPositiveInteger(set.reps)) {
        return "Reps must be a positive number.";
    }

    if ((!partial || Object.hasOwn(set, "weight")) && (!Number.isFinite(set.weight) || set.weight < 0)) {
        return "Weight must be a non negative number.";
    }

    return null;
}

export function validateSetUpdate(body) {
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
        return "A JSON object is required.";
    }

    const fields = Object.keys(body);
    if (fields.length === 0 || fields.some((field) => !["reps", "weight"].includes(field))) {
        return "Provide only reps and/or weight.";
    }

    return validateSetValues(body, true);
}

export function validateSets(sets) {
    if (!Array.isArray(sets) || sets.length === 0) {
        return "No sets input.";
    }

    for (const [index, set] of sets.entries()) {
        if (set === null || typeof set !== "object" || Array.isArray(set)) {
            return `sets[${index}] must be an object.`;
        }

        const error = validateSetValues(set);
        if (error) return error;
    }

    return null;
}
