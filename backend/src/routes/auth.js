import { Router } from "express";
import {
    createAuthClient,
    createLogoutClient,
    requireAuth,
    sendAuthServiceError,
    sendTokenError,
} from "../auth.js";

const router = Router();

router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
});

router.post("/login", async (req, res) => {
    const { email, password } = req.body ?? {};
    if (
        typeof email !== "string" ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
        typeof password !== "string" ||
        password.length === 0
    ) {
        return res.status(400).json({
            error: "A valid email and a non-empty password are required.",
        });
    }

    try {
        const { data, error } = await createAuthClient().auth.signInWithPassword({
            email: email.trim(),
            password,
        });
        if (error) throw error;
        if (!data?.user?.id || !data?.session?.access_token || !data?.session?.refresh_token) {
            return sendAuthServiceError(res);
        }

        const { access_token, refresh_token, token_type, expires_in, expires_at } = data.session;
        return res.status(200).json({
            user: { id: data.user.id, email: data.user.email },
            session: { access_token, refresh_token, token_type, expires_in, expires_at },
        });
    } catch (error) {
        if (["invalid_credentials", "email_not_confirmed", "user_banned"].includes(error?.code)) {
            return res.status(401).json({ error: "Invalid email or password." });
        }
        return sendAuthServiceError(res, error);
    }
});

router.post("/logout", requireAuth, async (req, res) => {
    try {
        // Explicit token + local scope avoids relying on shared client sessions
        // and leaves the user's other devices signed in.
        const { error } = await createLogoutClient().auth.admin.signOut(req.accessToken, "local");
        if (error) return sendTokenError(res, error);
        return res.status(204).end();
    } catch (error) {
        return sendTokenError(res, error);
    }
});

router.get("/me", requireAuth, (req, res) => {
    return res.status(200).json({
        user: { id: req.user.id, email: req.user.email },
    });
});

export default router;
