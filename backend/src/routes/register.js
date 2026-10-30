import { Router } from "express";

const router = Router();

router.post("/", async (req, res) => {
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

    return res.status(501).json({
        error: "Account creation is not connected yet."
    });
});


export default router;