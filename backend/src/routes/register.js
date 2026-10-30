import { Router } from "express";
import { createAuthClient, sendAuthServiceError } from "../auth.js";

const router = Router();

router.post("/", async (req, res) => {
    // prevent authentication responses from being cached
    res.set("Cache-Control", "no-store");

    const { email, password } = req.body ?? {};

    if (typeof email !== "string" || typeof password !== "string") {
        return res.status(400).json({
            error: "Email and password are required."
        });
    }

    const cleanedEmail = email.trim();

    
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanedEmail)) {
        return res.status(400).json({
            error: "Enter a valid email address."
        });
    }

    if (password.length < 8) {
        return res.status(400).json({
            error: "Password must be at least 8 characters."
        });
    }

    try {
    // Supabase creates the account and handles password hashing.
    const { error } = await createAuthClient().auth.signUp({
        email: cleanedEmail,
        password
    });

    if (error) {

        const existingAccount =
            error.code === "user_already_exists" ||
            error.code === "email_exists";

        if (!existingAccount) {
            if (
                error.code === "weak_password" ||
                error.code === "email_address_invalid" ||
                error.code === "validation_failed"
            ) {
                return res.status(400).json({
                    error: "Check your email and password requirements."
                });
            }

            return sendAuthServiceError(res, error);
        }
    }

    // Email confirmation may be required before the user can log in.
    // Avoid revealing whether this email already has an account.
    return res.status(202).json({
        message:
            "Registration request received. If confirmation is required, check your email before logging in."
    });
} catch (error) {
    return sendAuthServiceError(res, error);
}
});


export default router;