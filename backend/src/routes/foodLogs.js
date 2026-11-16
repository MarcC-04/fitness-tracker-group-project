import { Router } from "express";
import { supabase } from "../supabase.js";
import { requireAuth } from "../auth.js";

const router = Router();

// Responses contain private, per-user data, including authentication failures.
router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});
router.use(requireAuth);

router.post("/", async (req, res) => {
    const { food_id, grams, eaten_at } = req.body ?? {};

    const { data, error } = await supabase
        .from("food_logs")
        .insert({ user_id: req.user.id, food_id, grams, eaten_at })
        .select();

    if (error) {
        return res.status(500).json({ error: error.message });
    }

    res.status(201).json(data[0]);
});

router.get("/", async (req, res) => {
    const { date } = req.query;

    if (!date) {
        return res.status(400).json({ error: "date is required" });
    }

    const start = `${date}T00:00:00Z`;
    const end = `${date}T23:59:59.999Z`;

    const { data, error } = await supabase
        .from("food_logs")
        .select("*, foods(*)")
        .eq("user_id", req.user.id)
        .gte("eaten_at", start)
        .lte("eaten_at", end);

    if (error) {
        return res.status(500).json({ error: error.message });
    }

    res.status(200).json(data);
});

router.get("/totals", async (req, res) => {
    const { date } = req.query;

    if (!date) {
        return res.status(400).json({ error: "date is required" });
    }

    const start = `${date}T00:00:00Z`;
    const end = `${date}T23:59:59.999Z`;

    const { data, error } = await supabase
        .from("food_logs")
        .select("grams, foods(calories, protein, carbs, fat)")
        .eq("user_id", req.user.id)
        .gte("eaten_at", start)
        .lte("eaten_at", end);

    if (error) {
        return res.status(500).json({ error: error.message });
    }

    const totals = { calories: 0, protein: 0, carbs: 0, fat: 0 };

    for (const entry of data) {
        const factor = entry.grams / 100;
        totals.calories += entry.foods.calories * factor;
        totals.protein += entry.foods.protein * factor;
        totals.carbs += entry.foods.carbs * factor;
        totals.fat += entry.foods.fat * factor;
    }

    for (const key in totals) {
        totals[key] = Math.round(totals[key] * 10) / 10;
    }

    res.status(200).json(totals);
});

export default router;
