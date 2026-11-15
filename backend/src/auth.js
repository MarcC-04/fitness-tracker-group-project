import "dotenv/config";
import { createClient } from "@supabase/supabase-js";

function createServerClient(keyName) {
    const url = process.env.SUPABASE_URL;
    const key = process.env[keyName];
    if (!url || !key) {
        throw new Error("Supabase authentication is not configured.");
    }

    // Create a fresh client: persistSession:false still permits in-memory state.
    return createClient(url, key, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
        },
    });
}

export function createAuthClient() {
    return createServerClient("SUPABASE_PUBLISHABLE_KEY");
}

// Only for server-side session revocation; never sign a user into this client.
export function createLogoutClient() {
    return createServerClient("SUPABASE_SECRET_KEY");
}

export function sendAuthServiceError(res, error) {
    if (error?.status === 429) {
        return res.status(429).json({
            error: "Too many authentication requests. Please try again later.",
        });
    }
    // Do not expose provider diagnostics, credentials or configuration details.
    return res.status(503).json({
        error: "Authentication service unavailable. Please try again later.",
    });
}

const invalidTokenCodes = new Set([
    "bad_jwt",
    "invalid_jwt",
    "no_authorization",
    "session_not_found",
    "session_expired",
    "user_not_found",
    "user_banned",
]);

export function sendTokenError(res, error) {
    if (error && !invalidTokenCodes.has(error.code) && error.name !== "AuthSessionMissingError") {
        return sendAuthServiceError(res, error);
    }
    return res.set("WWW-Authenticate", "Bearer").status(401).json({
        error: "Invalid or expired bearer token.",
    });
}

// Reusable on any user-only route. Identity comes from Supabase, never user_id.
export async function requireAuth(req, res, next) {
    const match = /^Bearer[ \t]+(\S+)$/i.exec(req.get("Authorization") || "");
    if (!match) {
        return res.set("WWW-Authenticate", "Bearer").status(401).json({
            error: "A bearer token is required.",
        });
    }

    try {
        const token = match[1];
        const { data, error } = await createAuthClient().auth.getUser(token);
        if (error) return sendTokenError(res, error);
        if (!data?.user?.id) return sendTokenError(res);

        req.user = data.user;
        req.accessToken = token;
    } catch (error) {
        return sendTokenError(res, error);
    }
    return next();
}
