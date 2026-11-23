import { Router } from "express";
import { requireAuth } from "../auth.js";
import { supabase } from "../supabase.js";
import { isUuid } from "../workoutAuth.js";

const router = Router();
const summaryColumns = "id, name, created_at";
const detailColumns = "id, name, exercises, created_at";

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});
router.use(requireAuth);

router.param("templateId", (req, res, next, id) => {
    if (!isUuid(id)) return res.status(400).json({ error: "templateId must be a valid UUID." });
    next();
});

// Save a snapshot: later corrections to the original workout keep it independent.
router.post("/", async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((field) => !["name", "workoutId"].includes(field))) {
        return res.status(400).json({ error: "Provide name and workoutId only." });
    }
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 100) {
        return res.status(400).json({ error: "Template name must contain 1 to 100 characters." });
    }
    if (!isUuid(body.workoutId)) {
        return res.status(400).json({ error: "workoutId must be a valid UUID." });
    }

    try {
        const { data: workout, error: lookupError } = await supabase.from("workouts")
            .select("workout_exercises(exercise_name, exercise_order, target_sets, workout_sets(set_number, reps, weight))")
            .eq("id", body.workoutId)
            .eq("user_id", req.user.id)
            .maybeSingle();
        if (lookupError) throw lookupError;
        if (!workout) return res.status(404).json({ error: "Workout not found." });
        if (!workout.workout_exercises.length) {
            return res.status(400).json({ error: "Add an exercise before saving a template." });
        }

        const exercises = [...workout.workout_exercises]
            .sort((a, b) => a.exercise_order - b.exercise_order)
            .map((exercise) => ({
                exercise_name: exercise.exercise_name,
                exercise_order: exercise.exercise_order,
                target_sets: [...(exercise.workout_sets.length ? exercise.workout_sets : exercise.target_sets)]
                    .sort((a, b) => a.set_number - b.set_number)
                    .map(({ set_number, reps, weight }) => ({ set_number, reps, weight }))
            }));

        const { data, error } = await supabase.from("workout_templates")
            .insert({ user_id: req.user.id, name: body.name.trim(), exercises })
            .select(detailColumns)
            .single();
        if (error || !data) throw error || new Error("Template insert failed.");
        return res.status(201).json(data);
    } catch {
        return res.status(500).json({ error: "Unable to save template." });
    }
});

router.get("/", async (req, res) => {
    const offset = req.query.offset ?? "0";
    if (typeof offset !== "string" || !/^\d+$/.test(offset) ||
        !Number.isSafeInteger(Number(offset)) || Number(offset) > 2147483597) {
        return res.status(400).json({ error: "offset must be an integer from 0 to 2147483597." });
    }
    try {
        const { data, error } = await supabase.from("workout_templates")
            .select(summaryColumns)
            .eq("user_id", req.user.id)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(Number(offset), Number(offset) + 49);
        if (error) throw error;
        return res.status(200).json({ templates: data ?? [], offset: Number(offset), limit: 50 });
    } catch {
        return res.status(500).json({ error: "Unable to retrieve templates." });
    }
});

router.get("/:templateId", async (req, res) => {
    try {
        const { data, error } = await supabase.from("workout_templates")
            .select(detailColumns)
            .eq("id", req.params.templateId)
            .eq("user_id", req.user.id)
            .maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: "Template not found." });
        return res.status(200).json(data);
    } catch {
        return res.status(500).json({ error: "Unable to retrieve template." });
    }
});

router.post("/:templateId/start", async (req, res) => {
    if (req.body !== undefined && (!req.body || typeof req.body !== "object" ||
        Array.isArray(req.body) || Object.keys(req.body).length)) {
        return res.status(400).json({ error: "Send an empty JSON object to start from a template." });
    }
    try {
        const { data, error } = await supabase.rpc("start_workout_from_template", {
            p_template_id: req.params.templateId,
            p_user_id: req.user.id
        });
        if (error?.code === "PT404") return res.status(404).json({ error: "Template not found." });
        if (error || !data?.id) throw error || new Error("Workout creation failed.");
        return res.status(201).json(data);
    } catch {
        return res.status(500).json({ error: "Unable to start workout from template." });
    }
});

router.delete("/:templateId", async (req, res) => {
    try {
        const { data, error } = await supabase.from("workout_templates")
            .delete()
            .eq("id", req.params.templateId)
            .eq("user_id", req.user.id)
            .select("id")
            .maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: "Template not found." });
        return res.status(204).end();
    } catch {
        return res.status(500).json({ error: "Unable to delete template." });
    }
});

export default router;
