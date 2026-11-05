import express from "express";

const router = express.Router();

router.post("/", (req, res) => {
    const { exerciseId, sets } = req.body ?? {};
    //Checks exercise is a non empty string
    if (typeof exerciseId !== "string" || exerciseId.trim() === "") {
        return res.status(400).json({
            error: "No exercise found."
        });
    }
    //Check sets is greater than zero
    if (!Array.isArray(sets) || sets.length === 0) {
        return res.status(400).json({
            error: "No sets input."
        });
    }
    // Checks exerciseId to ensure it only contains letters
    if(/[^A-Za-z]/.test(exerciseId)){
        return res.status(400).json({
            error: "Exercise must contain only letters"
        });
    }

    // Checks every set is valid
    for (const [index, set] of sets.entries()) {
        if (set === null || typeof set !== "object" || Array.isArray(set)) {
            return res.status(400).json({
                error: `sets[${index}] must be an object.`
            });
        }
        // Checks reps are greater than zero and whole number
        if (!Number.isInteger(set.reps) || set.reps <= 0) {
            return res.status(400).json({
                error: `Reps must be a positive number.`
            });
        }
        // Checks weight is a non negative input
        if (!Number.isFinite(set.weight) || set.weight < 0) {
            return res.status(400).json({
                error: `Weight must be a non negative number.`
            });
        }
    }

    return res.status(200).json({
        message: "Workout Saved." , 
        exerciseId: exerciseId.toUpperCase()
    });
});

export default router;
