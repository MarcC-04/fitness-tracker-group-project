import express from "express";
import { validateExerciseName, validateSets } from "../workoutAuth.js";
import { supabase } from "../supabase.js";
import { requireAuth } from "../auth.js";
import { queueWorkoutOperation } from "../workoutQueue.js";

const router = express.Router();
router.use(requireAuth);

// Reject malformed route IDs before querying PostgreSQL.
const uuidPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

function validateUuidParam(req, res, next, value, name) {
    if (value.length !== 36 || !uuidPattern.test(value)) {
        return res.status(400).json({
            error: `${name} must be a valid UUID.`
        });
    }

    next();
}

router.param("workoutId", validateUuidParam);
router.param("exerciseId", validateUuidParam);

router.post("/", async (req, res) => {
    try {
        const {data, error} = await supabase
        .from("workouts")
        .insert({user_id: req.user.id})
        .select();

        if(error||!data?.[0]){
            return res.status(500).json({
                error: "Unable to start workout."
            });
        }
        return res.status(201).json(data[0]);
    }catch{
        return res.status(500).json({
            error: "Unable to start workout."
        });
    }
});
router.post("/:workoutId/exercises", queueWorkoutOperation(async (req, res) => {
    const { workoutId } = req.params;
    const { exerciseName, exerciseOrder } = req.body ?? {};

    const exerciseError = validateExerciseName(exerciseName);
    if (exerciseError) {
        return res.status(400).json({ error: exerciseError });
    }

    if (!Number.isInteger(exerciseOrder) || exerciseOrder <= 0) {
        return res.status(400).json({
            error: "Exercise order must be a positive integer."
        });
    }

    try {
        const { data: workout, error: lookupError } = await supabase
            .from("workouts")
            .select("id, completed_at")
            .eq("id", workoutId)
            .eq("user_id", req.user.id)
            .maybeSingle();

        if (lookupError) {
            throw lookupError;
        }

        if (!workout) {
            return res.status(404).json({
                error: "Workout not found."
            });
        }

        if (workout.completed_at !== null) {
            return res.status(409).json({
                error: "Workout is already completed."
            });
        }

        const { data, error } = await supabase
            .from("workout_exercises")
            .insert({
                workout_id: workoutId,
                exercise_name: exerciseName.toUpperCase(),
                exercise_order: exerciseOrder
            })
            .select();

        if (error?.code === "PT409") {
            return res.status(409).json({
                error: "Workout is already completed."
            });
        }

        if (error?.code === "23505") {
            return res.status(409).json({
                error: "Exercise order already exists for this workout."
            });
        }

        if (error || !data?.[0]) {
            throw new Error("Exercise insert failed.");
        }

        return res.status(201).json(data[0]);
    } catch {
        return res.status(500).json({
            error: "Unable to add exercise."
        });
    }
}));
router.post("/:workoutId/exercises/:exerciseId/sets", queueWorkoutOperation(async (req, res) => {
    const { workoutId, exerciseId } = req.params;
    const { setNumber, reps, weight } = req.body ?? {};

    if (!Number.isInteger(setNumber) || setNumber <= 0) {
        return res.status(400).json({
            error: "Set number must be a positive integer."
        });
    }

    const setsError = validateSets([{ reps, weight }]);
    if (setsError) {
        return res.status(400).json({ error: setsError });
    }

    try {
        const { data: exercise, error: lookupError } = await supabase
            .from("workout_exercises")
            .select("id, workouts!inner(completed_at)")
            .eq("id", exerciseId)
            .eq("workout_id", workoutId)
            .eq("workouts.user_id", req.user.id)
            .maybeSingle();

        if (lookupError) {
            throw lookupError;
        }

        if (!exercise) {
            return res.status(404).json({
                error: "Exercise not found."
            });
        }

        if (exercise.workouts.completed_at !== null) {
            return res.status(409).json({
                error: "Workout is already completed."
            });
        }

        const { data, error } = await supabase
            .from("workout_sets")
            .insert({
                workout_exercise_id: exerciseId,
                set_number: setNumber,
                reps,
                weight
            })
            .select();

        if (error?.code === "PT409") {
            return res.status(409).json({
                error: "Workout is already completed."
            });
        }

        if (error?.code === "23505") {
            return res.status(409).json({
                error: "Set number already exists for this exercise."
            });
        }

        if (error || !data?.[0]) {
            throw new Error("Set insert failed.");
        }

        return res.status(201).json(data[0]);
    } catch {
        return res.status(500).json({
            error: "Unable to log set."
        });
    }
}));
router.patch("/:workoutId/complete", queueWorkoutOperation(async (req, res) => {
    const { workoutId } = req.params;

    try {
        const { data: workout, error: lookupError } = await supabase
            .from("workouts")
            .select("id, completed_at")
            .eq("id", workoutId)
            .eq("user_id", req.user.id)
            .maybeSingle();

        if (lookupError) {
            throw lookupError;
        }

        if (!workout) {
            return res.status(404).json({
                error: "Workout not found."
            });
        }

        if (workout.completed_at !== null) {
            return res.status(409).json({
                error: "Workout is already completed."
            });
        }

        // This update waits for inserts holding the same workout row lock.
        const { data, error } = await supabase
            .from("workouts")
            .update({
                completed_at: new Date().toISOString()
            })
            .eq("id", workoutId)
            .eq("user_id", req.user.id)
            .is("completed_at", null)
            .select()
            .maybeSingle();

        if (error) {
            throw error;
        }

        if (!data) {
            return res.status(409).json({
                error: "Workout is already completed."
            });
        }

        return res.status(200).json(data);
    } catch {
        return res.status(500).json({
            error: "Unable to complete workout."
        });
    }
}, { completesWorkout: true }));
// Summary history is bounded and scoped to the verified user.
router.get("/", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
        const { data, error } = await supabase
            .from("workouts")
            .select("id, started_at, completed_at")
            .eq("user_id", req.user.id)
            .order("started_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(50);

        if (error) throw error;

        return res.status(200).json({ workouts: data ?? [] });
    } catch {
        return res.status(500).json({ error: "Unable to retrieve workout history." });
    }
});
router.get("/:workoutId", async (req, res) => {
    const { workoutId } = req.params;

    try {
        const { data, error } = await supabase
            .from("workouts")
            .select(`
                id,
                started_at,
                completed_at,
                workout_exercises (
                    id,
                    exercise_name,
                    exercise_order,
                    workout_sets (
                        id,
                        set_number,
                        reps,
                        weight
                    )
                )
            `)
            .eq("id", workoutId)
            .eq("user_id", req.user.id)
            .maybeSingle();

        if (error) {
            throw error;
        }

        if (!data) {
            return res.status(404).json({
                error: "Workout not found."
            });
        }

        return res.status(200).json(data);
    } catch {
        return res.status(500).json({
            error: "Unable to retrieve workout."
        });
    }
});
export default router;
