import { Router } from "express";
import { supabase } from "../supabase.js";
import { requireAuth } from "../auth.js";
import { foodStreaks, streakDateFormatter } from "../foodStreaks.js";

const router = Router();
const MAX_GRAMS = 5000;
// A local day is 23-25 hours around DST changes; allow some slack but keep
// ranges small so a client can't pull its whole history in one request.
const MAX_RANGE_MS = 48 * 60 * 60 * 1000;
// ISO 8601 timestamp with an explicit UTC offset, so the server never guesses a zone.
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,6})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001-01-01") return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function timestamp(value) {
    // Date parsing rolls impossible days over (Feb 30 -> Mar 2), so check the calendar date too.
    if (typeof value !== "string" || !TIMESTAMP.test(value) || !validDate(value.slice(0, 10))) return null;
    const date = new Date(value);
    return Number.isFinite(date.getTime()) ? date : null;
}

function positiveInteger(value) {
    return Number.isSafeInteger(value) && value > 0;
}

// Either a local-day range (from inclusive, to exclusive) or the legacy UTC `date`.
function dayRange(query) {
    const { date, from, to } = query;
    if (from !== undefined || to !== undefined) {
        const start = timestamp(from);
        const end = timestamp(to);
        if (!start || !end) return { error: "from and to must be ISO 8601 timestamps with a UTC offset." };
        if (end <= start || end - start > MAX_RANGE_MS) return { error: "to must be after from and at most 48 hours later." };
        return { apply: (q) => q.gte("eaten_at", start.toISOString()).lt("eaten_at", end.toISOString()) };
    }
    if (!date) return { error: "date is required" };
    if (!validDate(date)) return { error: "date must be a valid calendar date in YYYY-MM-DD format." };
    return { apply: (q) => q.gte("eaten_at", `${date}T00:00:00Z`).lte("eaten_at", `${date}T23:59:59.999Z`) };
}

function validateEntry(body) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "A JSON object is required." };
    const { food_id, grams, eaten_at } = body;
    if (!positiveInteger(food_id)) return { error: "food_id must be a positive integer." };
    if (typeof grams !== "number" || !Number.isFinite(grams) || grams <= 0 || grams > MAX_GRAMS) {
        return { error: `grams must be a number greater than 0 and at most ${MAX_GRAMS}.` };
    }
    let eaten = new Date();
    if (eaten_at !== undefined) {
        eaten = timestamp(eaten_at);
        if (!eaten) return { error: "eaten_at must be an ISO 8601 timestamp with a UTC offset." };
    }
    return { values: { food_id, grams, eaten_at: eaten.toISOString() } };
}

function databaseError(res) {
    return res.status(500).json({ error: "Could not access food logs. Please try again later." });
}

// Responses contain private, per-user data, including authentication failures.
router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});
router.use(requireAuth);

router.post("/", async (req, res) => {
    const { values, error: invalid } = validateEntry(req.body);
    if (invalid) return res.status(400).json({ error: invalid });

    try {
        const { data: food, error: lookupError } = await supabase
            .from("foods").select("id").eq("id", values.food_id).maybeSingle();
        if (lookupError) return databaseError(res);
        if (!food) return res.status(400).json({ error: "food_id does not match an existing food." });

        const { data, error } = await supabase
            .from("food_logs")
            .insert({ user_id: req.user.id, ...values })
            .select();
        if (error || !data?.[0]) return databaseError(res);
        return res.status(201).json(data[0]);
    } catch {
        return databaseError(res);
    }
});

router.get("/", async (req, res) => {
    const range = dayRange(req.query);
    if (range.error) return res.status(400).json({ error: range.error });

    try {
        const { data, error } = await range.apply(
            supabase.from("food_logs").select("*, foods(*)").eq("user_id", req.user.id)
        );
        if (error) return databaseError(res);
        return res.status(200).json(data);
    } catch {
        return databaseError(res);
    }
});

router.get("/totals", async (req, res) => {
    const range = dayRange(req.query);
    if (range.error) return res.status(400).json({ error: range.error });

    try {
        const { data, error } = await range.apply(
            supabase.from("food_logs").select("grams, foods(calories, protein, carbs, fat)").eq("user_id", req.user.id)
        );
        if (error) return databaseError(res);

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
        return res.status(200).json(totals);
    } catch {
        return databaseError(res);
    }
});

router.get("/streaks", async (req, res) => {
    const formatter = streakDateFormatter(req.query.timezone);
    if (!formatter) return res.status(400).json({ error: "timezone must be a valid IANA time zone." });

    const now = new Date();
    try {
        const rows = [];
        let cursor;
        // Advance by ID so deletions on earlier pages cannot shift later pages.
        // Read until empty, since the server can return fewer rows than requested.
        while (true) {
            const page = supabase.from("food_logs").select("id, eaten_at")
                .eq("user_id", req.user.id).order("id", { ascending: true }).limit(1000);
            if (cursor !== undefined) page.gt("id", cursor);
            const { data, error } = await page;
            if (error || !Array.isArray(data)) return databaseError(res);
            if (!data.length) break;
            for (const row of data) rows.push(row);
            cursor = data.at(-1).id;
        }
        return res.json(foodStreaks(rows, formatter, now));
    } catch {
        return databaseError(res);
    }
});

router.delete("/:logId", async (req, res) => {
    const { logId } = req.params;
    // food_logs.id type isn't tracked in this repo; accept integer or UUID ids.
    const id = /^[1-9]\d{0,15}$/.test(logId) ? Number(logId) : UUID.test(logId) ? logId : null;
    if (id === null || (typeof id === "number" && !Number.isSafeInteger(id))) {
        return res.status(400).json({ error: "logId must be a positive integer or UUID." });
    }

    try {
        const { data, error } = await supabase.from("food_logs").delete()
            .eq("id", id).eq("user_id", req.user.id).select("id").maybeSingle();
        if (error) return databaseError(res);
        if (!data) return res.status(404).json({ error: "Food log entry not found." });
        return res.status(200).json({ id: data.id });
    } catch {
        return databaseError(res);
    }
});

export default router;
