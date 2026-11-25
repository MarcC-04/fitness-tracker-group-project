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

router.get("/barcode/:barcode", async (req, res) => {
    const { barcode } = req.params;

    const { data: existing, error } = await supabase
        .from("foods")
        .select("*")
        .eq("barcode", barcode)
        .maybeSingle();

    if (error) {
        return res.status(500).json({ error: error.message });
    }

    if (existing) {
        return res.status(200).json(existing);
    }

        const offResponse = await fetch(
        `https://world.openfoodfacts.org/api/v2/product/${barcode}.json?fields=product_name,nutriments`,
        { headers: { "User-Agent": "GetFitGetRich/1.0 (CS353 student project)" } }
    );

    if (offResponse.status === 404) {
        return res.status(404).json({ error: "Food not found" });
    }

    if (!offResponse.ok) {
        return res.status(502).json({ error: "Food database unavailable" });
    }

        const offData = await offResponse.json();
    const product = offData.product;

    if (offData.status !== 1 || !product) {
        return res.status(404).json({ error: "Food not found" });
    }
	//last part to test
    const nutriments = product.nutriments ?? {};

    const { data: saved, error: insertError } = await supabase
        .from("foods")
        .insert({
            name: product.product_name || "Unknown product",
            calories: nutriments["energy-kcal_100g"] ?? 0,
            protein: nutriments.proteins_100g ?? 0,
            carbs: nutriments.carbohydrates_100g ?? 0,
            fat: nutriments.fat_100g ?? 0,
            barcode,
        })
        .select()
        .single();

    if (insertError) {
        return res.status(500).json({ error: insertError.message });
    }

    res.status(201).json(saved);
});

export default router;
