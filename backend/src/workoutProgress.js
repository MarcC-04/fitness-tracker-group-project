import { supabase } from "./supabase.js";

// Keyset pagination reads past both the history endpoint's 50-row limit and
// PostgREST's configurable row cap. Only an empty page means we are finished.
async function readAll(makeQuery) {
    const rows = [];
    let cursor;
    while (true) {
        let query = makeQuery().order("id", { ascending: true });
        if (cursor) query = query.gt("id", cursor);
        const { data, error } = await query.limit(500);
        if (error || !Array.isArray(data)) throw error || new Error("Progress read failed.");
        if (!data.length) return rows;
        const next = data[data.length - 1].id;
        if (!next || (cursor && next <= cursor)) throw new Error("Progress cursor did not advance.");
        rows.push(...data);
        cursor = next;
    }
}

export function summarizeProgress(workouts, exercises, sets) {
    const completed = new Map(workouts.filter(row => row.completed_at &&
        Number.isFinite(Date.parse(row.completed_at))).map(row => [row.id, {
        id: row.id, completed_at: row.completed_at
    }]));
    const exerciseById = new Map();
    const byName = new Map();
    for (const exercise of exercises) {
        if (!completed.has(exercise.workout_id)) continue;
        const name = exercise.exercise_name.toUpperCase();
        exerciseById.set(exercise.id, { ...exercise, name });
        if (!byName.has(name)) byName.set(name, new Map());
    }
    for (const set of sets) {
        const exercise = exerciseById.get(set.workout_exercise_id);
        if (!exercise || typeof set.weight !== "number" || !Number.isFinite(set.weight) || set.weight < 0) continue;
        const points = byName.get(exercise.name);
        const previous = points.get(exercise.workout_id);
        if (!previous || set.weight > previous.max_weight) {
            points.set(exercise.workout_id, {
                workout_id: exercise.workout_id,
                completed_at: completed.get(exercise.workout_id).completed_at,
                max_weight: set.weight
            });
        }
    }
    const chronological = (a, b) => Date.parse(a.completed_at) - Date.parse(b.completed_at) ||
        (a.workout_id || a.id).localeCompare(b.workout_id || b.id);
    return {
        completed_workouts: [...completed.values()].sort(chronological),
        exercises: [...byName].sort(([a], [b]) => a.localeCompare(b))
            .map(([name, points]) => ({ name, points: [...points.values()].sort(chronological) }))
    };
}

export async function getWorkoutProgress(req, res) {
    res.set("Cache-Control", "no-store");
    try {
        const userId = req.user.id;
        const workouts = await readAll(() => supabase.from("workouts")
            .select("id, completed_at")
            .eq("user_id", userId)
            .not("completed_at", "is", null));
        if (!workouts.length) return res.status(200).json({ completed_workouts: [], exercises: [] });

        // Page exercises and performed sets independently: an embedded sets array
        // could itself be capped. Every page checks ownership through its parent.
        const [exercises, sets] = await Promise.all([
            readAll(() => supabase.from("workout_exercises")
                .select("id, workout_id, exercise_name, workouts!inner(id)")
                .eq("workouts.user_id", userId)
                .not("workouts.completed_at", "is", null)),
            readAll(() => supabase.from("workout_sets")
                .select("id, workout_exercise_id, weight, workout_exercises!inner(workouts!inner(id))")
                .eq("workout_exercises.workouts.user_id", userId)
                .not("workout_exercises.workouts.completed_at", "is", null))
        ]);
        return res.status(200).json(summarizeProgress(workouts, exercises, sets));
    } catch {
        return res.status(500).json({ error: "Unable to retrieve workout progress." });
    }
}
