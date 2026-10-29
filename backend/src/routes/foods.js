import { Router } from "express";
import { supabase } from "../supabase.js";

const router = Router();

router.get("/", async (req, res) => {
    const { data, error } = await supabase.from("foods").select("*");

    if (error) {
        return res.status(500).json({ error: error.message });
    }

    res.status(200).json(data);
});

router.post("/", async (req, res) => {
    const { name, calories, protein, carbs, fat } = req.body;

    const { data, error } = await supabase
        .from("foods")
        .insert({ name, calories, protein, carbs, fat })
        .select();

    if (error) {
        return res.status(500).json({ error: error.message });
    }

    res.status(201).json(data[0]);
});

export default router;
