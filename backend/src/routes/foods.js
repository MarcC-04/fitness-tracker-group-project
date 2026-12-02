import { Router } from "express";
import { supabase } from "../supabase.js";
import { requireAuth } from "../auth.js";
import { normaliseQuery, searchFoods, SearchError, MIN_QUERY, MAX_QUERY } from "../foodSearch.js";

const router = Router();
const BARCODE = /^(?:[0-9]{8}|[0-9]{12,14})$/;
const OFF_TIMEOUT_MS = 5000;

function invalidBarcode(res) {
    return res.status(400).json({ error: "barcode must contain 8, 12, 13 or 14 digits." });
}

function cachedFood(barcode) {
    return supabase.from("foods").select("*").eq("barcode", barcode).maybeSingle();
}

function isObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validNutrient(value) {
    return Number.isFinite(value) && value >= 0;
}

function mapProduct(product, barcode) {
    if (!isObject(product) || !isObject(product.nutriments)) return null;

    const name = product.product_name ?? "Unknown product";
    if (typeof name !== "string" || name.includes("\0")) return null;

    const nutriments = product.nutriments;
    let calories = nutriments["energy-kcal_100g"];
    // OFF's energy_100g and energy-kj_100g are in kJ, independent of energy_unit.
    if (calories === undefined || calories === null) {
        const kilojoules = nutriments["energy-kj_100g"] ?? nutriments.energy_100g;
        if (!validNutrient(kilojoules)) return null;
        calories = kilojoules / 4.184;
    }

    const nutrients = {
        calories,
        protein: nutriments.proteins_100g,
        carbs: nutriments.carbohydrates_100g,
        fat: nutriments.fat_100g,
    };
    // Food-log totals require every value; unknown must never become zero.
    if (!Object.values(nutrients).every(validNutrient)) return null;

    return { name: name.trim() || "Unknown product", ...nutrients, barcode };
}

async function fetchProduct(barcode) {
    const controller = new AbortController();
    let timer;
    const deadline = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
            reject(new DOMException("Food database request timed out", "TimeoutError"));
            controller.abort();
        }, OFF_TIMEOUT_MS);
    });

    try {
        // One deadline covers both fetching headers and reading/parsing the body.
        return await Promise.race([
            (async () => {
                const response = await fetch(
                    "https://world.openfoodfacts.org/api/v2/product/" + encodeURIComponent(barcode) +
                    ".json?fields=product_name,nutriments",
                    {
                        headers: { "User-Agent": "GetFitGetRich/1.0 (CS353 student project)" },
                        signal: controller.signal,
                    }
                );
                return { response, data: response.ok ? await response.json() : null };
            })(),
            deadline,
        ]);
    } finally {
        clearTimeout(timer);
    }
}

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

// Name search on Open Food Facts. Results are choices only; picking one goes
// through the barcode route below, which saves it. See src/foodSearch.js.
router.get("/search", (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
}, requireAuth, async (req, res) => {
    const query = normaliseQuery(req.query.q);
    if (!query) {
        return res.status(400).json({ error: `q must contain ${MIN_QUERY}-${MAX_QUERY} letters or numbers.` });
    }

    let results;
    try {
        results = await searchFoods(query);
    } catch (error) {
        if (!(error instanceof SearchError)) {
            return res.status(502).json({ error: "Online food search is unavailable. Please try again later." });
        }
        if (error.retryAfter) res.set("Retry-After", String(error.retryAfter));
        return res.status(error.status).json({ error: error.message });
    }

    // Point out products that are already saved, so the client can use them
    // without another Open Food Facts request. This is only a shortcut.
    const saved = new Map();
    if (results.length) {
        try {
            const { data, error } = await supabase.from("foods").select("id, barcode")
                .in("barcode", results.map((result) => result.barcode));
            if (!error && Array.isArray(data)) {
                for (const row of data) saved.set(row.barcode, row.id);
            }
        } catch {
            // The search results are still useful without the shortcut.
        }
    }

    res.status(200).json({
        query,
        results: results.map((result) => ({ ...result, food_id: saved.get(result.barcode) ?? null })),
    });
});

// Requires auth: a lookup can write to the shared foods table.
router.get(["/barcode", "/barcode/:barcode"], (req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
}, requireAuth, async (req, res) => {
    const { barcode } = req.params;
    if (typeof barcode !== "string" || !BARCODE.test(barcode)) return invalidBarcode(res);

    const { data: existing, error } = await cachedFood(barcode);

    if (error) {
        return res.status(500).json({ error: error.message });
    }

    if (existing) {
        return res.status(200).json(existing);
    }

    let off;
    try {
        off = await fetchProduct(barcode);
    } catch (error) {
        const timedOut = error?.name === "TimeoutError";
        return res.status(timedOut ? 504 : 502).json({
            error: timedOut ? "Food database request timed out" : "Food database unavailable",
        });
    }

    if (off.response.status === 404) {
        return res.status(404).json({ error: "Food not found" });
    }
    if (!off.response.ok) {
        return res.status(502).json({ error: "Food database unavailable" });
    }

    if (!isObject(off.data) || (off.data.status !== 0 && off.data.status !== 1)) {
        return res.status(502).json({ error: "Food database returned an invalid response" });
    }
    if (off.data.status === 0) {
        return res.status(404).json({ error: "Food not found" });
    }

    const food = mapProduct(off.data.product, barcode);
    if (!food) {
        return res.status(502).json({ error: "Food database returned invalid or incomplete product data" });
    }

    const { data: saved, error: insertError } = await supabase
        .from("foods")
        .insert(food)
        .select()
        .single();

    if (insertError?.code === "23505") {
        const { data: concurrent, error: readError } = await cachedFood(barcode);
        if (readError) return res.status(500).json({ error: readError.message });
        if (concurrent) return res.status(200).json(concurrent);
    }
    if (insertError) {
        return res.status(500).json({ error: insertError.message });
    }

    res.status(201).json(saved);
});

// Express decodes route parameters before invoking the handler.
router.use("/barcode", (error, req, res, next) => {
    if (error instanceof URIError) return invalidBarcode(res);
    next(error);
});

export default router;
