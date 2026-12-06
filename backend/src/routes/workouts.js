import express from "express";
import { isPositiveInteger, isUuid, validateExerciseName, validateSets, validateSetUpdate } from "../workoutAuth.js";
import { supabase } from "../supabase.js";
import { requireAuth } from "../auth.js";
import { queueWorkoutOperation } from "../workoutQueue.js";
import { getWorkoutProgress } from "../workoutProgress.js";

const router = express.Router();
router.use(requireAuth);

// Reject malformed route IDs before querying PostgreSQL.
function validateUuidParam(req, res, next, value, name) {
    if (!isUuid(value)) {
        return res.status(400).json({
            error: `${name} must be a valid UUID.`
        });
    }

    next();
}

router.param("workoutId", validateUuidParam);
router.param("exerciseId", validateUuidParam);
router.param("setId", validateUuidParam);

function findOwnedExercise(workoutId, exerciseId, userId) {
    return supabase.from("workout_exercises")
        .select("id, workouts!inner(completed_at)")
        .eq("id", exerciseId)
        .eq("workout_id", workoutId)
        .eq("workouts.user_id", userId)
        .maybeSingle();
}

// Select the row to allow rolling out the optional name column independently,
// but expose only public summary fields rather than arbitrary database columns.
function publicWorkoutSummary(workout) {
    return {
        id: workout.id,
        started_at: workout.started_at,
        completed_at: workout.completed_at,
        ...(workout.template_name === undefined ? {} : { template_name: workout.template_name }),
    };
}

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

    if (!isPositiveInteger(exerciseOrder)) {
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

    if (!isPositiveInteger(setNumber)) {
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
// Corrections are allowed for both ongoing and completed workouts.
router.patch("/:workoutId/exercises/:exerciseId", queueWorkoutOperation(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).length !== 1 || !Object.hasOwn(body, "exerciseName")) {
        return res.status(400).json({ error: "Provide only exerciseName." });
    }

    const validationError = validateExerciseName(body.exerciseName);
    if (validationError) return res.status(400).json({ error: validationError });

    const { workoutId, exerciseId } = req.params;
    try {
        const { data: exercise, error: lookupError } = await findOwnedExercise(workoutId, exerciseId, req.user.id);
        if (lookupError) throw lookupError;
        if (!exercise) return res.status(404).json({ error: "Exercise not found." });

        const { data, error } = await supabase.from("workout_exercises")
            .update({ exercise_name: body.exerciseName.toUpperCase() })
            .eq("id", exerciseId)
            .eq("workout_id", workoutId)
            .select()
            .maybeSingle();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: "Exercise not found." });
        return res.status(200).json(data);
    } catch {
        return res.status(500).json({ error: "Unable to update exercise." });
    }
}));

router.patch("/:workoutId/exercises/:exerciseId/sets/:setId", queueWorkoutOperation(async (req, res) => {
    res.set("Cache-Control", "no-store");
    const validationError = validateSetUpdate(req.body);
    if (validationError) return res.status(400).json({ error: validationError });

    const { workoutId, exerciseId, setId } = req.params;
    try {
        const { data: exercise, error: lookupError } = await findOwnedExercise(workoutId, exerciseId, req.user.id);
        if (lookupError) throw lookupError;
        if (!exercise) return res.status(404).json({ error: "Exercise not found." });

        const changes = {};
        if (Object.hasOwn(req.body, "reps")) changes.reps = req.body.reps;
        if (Object.hasOwn(req.body, "weight")) changes.weight = req.body.weight;
        const { data, error } = await supabase.from("workout_sets")
            .update(changes)
            .eq("id", setId)
            .eq("workout_exercise_id", exerciseId)
            .select()
            .maybeSingle();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: "Set not found." });
        return res.status(200).json(data);
    } catch {
        return res.status(500).json({ error: "Unable to update set." });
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
// Cancellation and deletion both discard the owned session and its child rows.
router.delete("/:workoutId", queueWorkoutOperation(async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
        const { data, error } = await supabase.from("workouts")
            .delete()
            .eq("id", req.params.workoutId)
            .eq("user_id", req.user.id)
            .select("id")
            .maybeSingle();

        if (error) throw error;
        if (!data) return res.status(404).json({ error: "Workout not found." });
        return res.status(204).end();
    } catch {
        return res.status(500).json({ error: "Unable to delete workout." });
    }
}));

// Summary history is bounded and scoped to the verified user.
router.get("/", async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
        const { data, error } = await supabase
            .from("workouts")
            .select("*")
            .eq("user_id", req.user.id)
            .order("started_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(50);

        if (error) throw error;

        return res.status(200).json({ workouts: (data ?? []).map(publicWorkoutSummary) });
    } catch {
        return res.status(500).json({ error: "Unable to retrieve workout history." });
    }
});
// Keep the static progress path before UUID workout detail matching.
router.get("/progress", getWorkoutProgress);
router.get("/:workoutId", async (req, res) => {
    const { workoutId } = req.params;

    try {
        const { data, error } = await supabase
            .from("workouts")
            .select(`
                *,
                workout_exercises (
                    id,
                    exercise_name,
                    exercise_order,
                    target_sets,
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

        return res.status(200).json({
            ...publicWorkoutSummary(data),
            workout_exercises: data.workout_exercises,
        });
    } catch {
        return res.status(500).json({
            error: "Unable to retrieve workout."
        });
    }
});
export default router;
