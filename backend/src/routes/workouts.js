import express from "express";

const router = express.Router();

// Validate the workout before database storage is added
router.post("/", (req, res) => {
    const { exerciseId, sets } = req.body ?? {};

    if (typeof exerciseId !== "string" || exerciseId.trim() === "") {
        return res.status(400).json({
            error: "No exercise found."
        });
    }

    if (!Array.isArray(sets) || sets.length === 0) {
        return res.status(400).json({
            error: "No sets input."
        });
    }

    // Check every set, stopping at the first invalid value
    for (const [index, set] of sets.entries()) {
        if (set === null || typeof set !== "object" || Array.isArray(set)) {
            return res.status(400).json({
                error: `sets[${index}] must be an object.`
            });
        }

        if (!Number.isInteger(set.reps) || set.reps <= 0) {
            return res.status(400).json({
                error: `sets[${index}].reps must be a positive integer.`
            });
        }

        if (!Number.isFinite(set.weight) || set.weightKg < 0) {
            return res.status(400).json({
                error: `sets[${index}].weightKg must be a finite, non-negative number.`
            });
        }
    }

    // This confirms validation only; the workout is not saved yet
    return res.status(200).json({
        message: "Workout Saved."
    });
});

export default router;
