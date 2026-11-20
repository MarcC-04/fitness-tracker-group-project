import { Router } from "express";
import { supabase } from "../supabase.js";
import { requireAuth } from "../auth.js";

const router = Router();
const COLUMNS = "id, description, amount_cents, purchased_on";
const MAX_CENTS = 2147483647;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validDate(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < "0001-01-01") return false;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

// A week parameter is any date in that week, not necessarily its Monday.
function weekBounds(value) {
    if (!validDate(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    const start = date.toISOString().slice(0, 10);
    date.setUTCDate(date.getUTCDate() + 6);
    const end = date.toISOString().slice(0, 10);
    return validDate(start) && validDate(end) ? { week_start: start, week_end: end } : null;
}

function validatePurchase(body, partial) {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        return { error: "A JSON object is required." };
    }
    const values = {};
    if (!partial || "description" in body) {
        if (typeof body.description !== "string" || !body.description.trim() || body.description.trim().length > 200) {
            return { error: "description must be a non-empty string of at most 200 characters." };
        }
        values.description = body.description.trim();
    }
    if (!partial || "amount_cents" in body) {
        if (!Number.isInteger(body.amount_cents) || body.amount_cents < 0 || body.amount_cents > MAX_CENTS) {
            return { error: `amount_cents must be an integer between 0 and ${MAX_CENTS}.` };
        }
        values.amount_cents = body.amount_cents;
    }
    if (!partial || "purchased_on" in body) {
        if (!validDate(body.purchased_on)) {
            return { error: "purchased_on must be a valid calendar date in YYYY-MM-DD format (years 0001-9999)." };
        }
        values.purchased_on = body.purchased_on;
    }
    if (!Object.keys(values).length) {
        return { error: "Provide at least one of: description, amount_cents, purchased_on." };
    }
    return { values };
}

function databaseError(res) {
    return res.status(500).json({ error: "Could not access food purchases. Please try again later." });
}

function inWeek(query, bounds) {
    return query.gte("purchased_on", bounds.week_start).lte("purchased_on", bounds.week_end);
}

// Profile stores currency units, not cents. Round its decimal representation to
// the nearest cent without multiplying a binary fractional amount by 100.
function budgetCents(value) {
    if (value === null || value === undefined) return null;
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0 || amount > 100000) throw new Error("Invalid stored budget");
    if (amount < 0.005) return 0;
    const [whole, fraction = ""] = String(amount).split(".");
    return Number(whole) * 100 + Number((fraction + "00").slice(0, 2)) + (Number(fraction[2] || 0) >= 5 ? 1 : 0);
}

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});
router.use(requireAuth);

// Paginated history, optionally restricted to one Monday-Sunday week.
router.get("/", async (req, res) => {
    const { week, limit = "50", offset = "0" } = req.query;
    const bounds = week === undefined ? null : weekBounds(week);
    if (week !== undefined && !bounds) {
        return res.status(400).json({ error: "week must be a valid YYYY-MM-DD date within a complete Monday-Sunday week." });
    }
    if (typeof limit !== "string" || !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 100 ||
        typeof offset !== "string" || !/^\d+$/.test(offset) || !Number.isSafeInteger(Number(offset)) || Number(offset) > 2147483547) {
        return res.status(400).json({ error: "limit must be an integer from 1 to 100; offset must be an integer from 0 to 2147483547." });
    }
    try {
        let query = supabase.from("food_purchases").select(COLUMNS).eq("user_id", req.user.id);
        if (bounds) query = inWeek(query, bounds);
        const { data, error } = await query
            .order("purchased_on", { ascending: false }).order("id", { ascending: false })
            .range(Number(offset), Number(offset) + Number(limit) - 1);
        if (error) return databaseError(res);
        return res.json({ purchases: data, limit: Number(limit), offset: Number(offset), ...(bounds || {}) });
    } catch {
        return databaseError(res);
    }
});

router.get("/weekly", async (req, res) => {
    const bounds = weekBounds(req.query.week ?? new Date().toISOString().slice(0, 10));
    if (!bounds) {
        return res.status(400).json({ error: "week must be a valid YYYY-MM-DD date within a complete Monday-Sunday week." });
    }
    try {
        const { data: profile, error: profileError } = await supabase.from("profiles")
            .select("weekly_food_budget").eq("id", req.user.id).maybeSingle();
        if (profileError) return databaseError(res);
        const weekly_budget_cents = budgetCents(profile?.weekly_food_budget);
        let total_spent_cents = 0;
        let offset = 0;
        // Read every page: Supabase caps rows per request. Totals must never be
        // calculated from just the first history page or the provider row limit.
        while (true) {
            const { data, error } = await inWeek(supabase.from("food_purchases")
                .select("amount_cents").eq("user_id", req.user.id), bounds)
                .order("id", { ascending: true }).range(offset, offset + 999);
            if (error) return databaseError(res);
            if (!data.length) break;
            for (const purchase of data) {
                total_spent_cents += purchase.amount_cents;
                if (!Number.isSafeInteger(total_spent_cents)) return databaseError(res);
            }
            offset += data.length;
        }
        return res.json({
            ...bounds,
            weekly_budget_cents,
            total_spent_cents,
            remaining_budget_cents: weekly_budget_cents === null ? null : weekly_budget_cents - total_spent_cents,
            over_budget: weekly_budget_cents === null ? null : total_spent_cents > weekly_budget_cents,
        });
    } catch {
        return databaseError(res);
    }
});

router.post("/", async (req, res) => {
    const { values, error: validationError } = validatePurchase(req.body, false);
    if (validationError) return res.status(400).json({ error: validationError });
    try {
        const { data, error } = await supabase.from("food_purchases")
            .insert({ ...values, user_id: req.user.id }).select(COLUMNS).single();
        if (error) return databaseError(res);
        return res.status(201).json({ purchase: data });
    } catch {
        return databaseError(res);
    }
});

router.param("purchaseId", (req, res, next, id) => {
    if (!UUID.test(id)) return res.status(400).json({ error: "purchaseId must be a valid UUID." });
    next();
});

router.patch("/:purchaseId", async (req, res) => {
    const { values, error: validationError } = validatePurchase(req.body, true);
    if (validationError) return res.status(400).json({ error: validationError });
    try {
        // Ownership is part of the mutation itself; no separate check/write race.
        const { data, error } = await supabase.from("food_purchases").update(values)
            .eq("id", req.params.purchaseId).eq("user_id", req.user.id).select(COLUMNS).maybeSingle();
        if (error) return databaseError(res);
        if (!data) return res.status(404).json({ error: "Food purchase not found." });
        return res.json({ purchase: data });
    } catch {
        return databaseError(res);
    }
});

router.delete("/:purchaseId", async (req, res) => {
    try {
        const { data, error } = await supabase.from("food_purchases").delete()
            .eq("id", req.params.purchaseId).eq("user_id", req.user.id).select(COLUMNS).maybeSingle();
        if (error) return databaseError(res);
        if (!data) return res.status(404).json({ error: "Food purchase not found." });
        return res.json({ purchase: data });
    } catch {
        return databaseError(res);
    }
});

export default router;
