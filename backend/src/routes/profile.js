import { Router } from "express";
import { supabase } from "../supabase.js";
import { requireAuth } from "../auth.js";

const router = Router();

const PROFILE_COLUMNS =
    "id, display_name, height_cm, weight_kg, daily_calorie_goal, weekly_food_budget, goal, level, age";

// Fields a user may edit. Anything else in the body (id, user_id, email) is ignored.
const rules = {
    display_name: {
        check: (v) => typeof v === "string" && v.trim().length > 0 && v.trim().length <= 50,
        clean: (v) => v.trim(),
        message: "display_name must be a non-empty string of at most 50 characters.",
    },
    height_cm: {
        check: (v) => Number.isFinite(v) && v >= 50 && v <= 300,
        message: "height_cm must be a number between 50 and 300.",
    },
    weight_kg: {
        check: (v) => Number.isFinite(v) && v >= 20 && v <= 500,
        message: "weight_kg must be a number between 20 and 500.",
    },
    daily_calorie_goal: {
        check: (v) => Number.isInteger(v) && v >= 500 && v <= 10000,
        message: "daily_calorie_goal must be a whole number between 500 and 10000.",
    },
    weekly_food_budget: {
        check: (v) => Number.isFinite(v) && v >= 0 && v <= 100000,
        message: "weekly_food_budget must be a number between 0 and 100000.",
    },
    goal: {
        check: (v) => ["Lose weight", "Build muscle", "Get fitter"].includes(v),
        message: "goal must be one of: Lose weight, Build muscle, Get fitter.",
    },
    level: {
        check: (v) => ["Beginner", "Intermediate", "Advanced"].includes(v),
        message: "level must be one of: Beginner, Intermediate, Advanced.",
    },
    age: {
        check: (v) => Number.isInteger(v) && v >= 13 && v <= 100,
        message: "age must be a whole number between 13 and 100.",
    },
};

function toResponse(user, row) {
    return {
        id: user.id,
        email: user.email,
        display_name: row?.display_name ?? null,
        height_cm: row?.height_cm ?? null,
        weight_kg: row?.weight_kg ?? null,
        daily_calorie_goal: row?.daily_calorie_goal ?? null,
        weekly_food_budget: row?.weekly_food_budget ?? null,
        goal: row?.goal ?? null,
        level: row?.level ?? null,
        age: row?.age ?? null,
    };
}

function sendDatabaseError(res) {
    // Do not expose database diagnostics to the client.
    return res.status(500).json({ error: "Could not access the profile. Please try again later." });
}

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});

router.use(requireAuth);

// The user id always comes from the verified token, never from the request.
router.get("/", async (req, res) => {
    try {
        const { data, error } = await supabase
            .from("profiles")
            .select(PROFILE_COLUMNS)
            .eq("id", req.user.id)
            .maybeSingle();

        if (error) return sendDatabaseError(res);

        return res.status(200).json({ profile: toResponse(req.user, data) });
    } catch {
        return sendDatabaseError(res);
    }
});

router.put("/", async (req, res) => {
    const body = req.body;
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
        return res.status(400).json({ error: "A JSON object is required." });
    }

    const updates = {};
    for (const [field, rule] of Object.entries(rules)) {
        if (!(field in body)) continue;
        if (!rule.check(body[field])) {
            return res.status(400).json({ error: rule.message });
        }
        updates[field] = rule.clean ? rule.clean(body[field]) : body[field];
    }

    if (Object.keys(updates).length === 0) {
        return res.status(400).json({
            error: "Provide at least one of: " + Object.keys(rules).join(", ") + ".",
        });
    }

    // Upsert so the route works whether or not registration created a row.
    try {
        const { data, error } = await supabase
            .from("profiles")
            .upsert({ id: req.user.id, ...updates, updated_at: new Date().toISOString() })
            .select(PROFILE_COLUMNS)
            .single();

        if (error) return sendDatabaseError(res);

        return res.status(200).json({ profile: toResponse(req.user, data) });
    } catch {
        return sendDatabaseError(res);
    }
});

export default router;
