import { Router } from "express";
import { supabase } from "../supabase.js";
import { requireAuth } from "../auth.js";

const router = Router();
// Per-100g values: macros can't exceed 100g, and pure fat is ~900 kcal.
const LIMITS = { calories: 1000, protein: 100, carbs: 100, fat: 100 };

function validateFood(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "A JSON object is required." };
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 200) return { error: "name must be a non-empty string of at most 200 characters." };
    const values = { name };
    for (const [key, max] of Object.entries(LIMITS)) {
        const value = body[key];
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) {
            return { error: `${key} must be a number between 0 and ${max} (per 100g).` };
        }
        values[key] = value;
    }
    return { values };
}

router.get("/", async (req, res) => {
    const { data, error } = await supabase.from("foods").select("*");

    if (error) {
        return res.status(500).json({ error: "Could not load foods. Please try again later." });
    }

    res.status(200).json(data);
});

router.post("/", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
}, requireAuth, async (req, res) => {
    const { values, error: invalid } = validateFood(req.body);
    if (invalid) return res.status(400).json({ error: invalid });

    try {
        const { data, error } = await supabase.from("foods").insert(values).select();
        if (error || !data?.[0]) {
            return res.status(500).json({ error: "Could not save food. Please try again later." });
        }
        return res.status(201).json(data[0]);
    } catch {
        return res.status(500).json({ error: "Could not save food. Please try again later." });
    }
});

export default router;
