import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { createAuthClient, createLogoutClient } from "../src/auth.js";

beforeEach(() => {
    createClient.mockImplementation(() => ({ auth: {} }));
});

describe("server-side authentication client configuration", () => {
    it.each([
        ["ordinary authentication", createAuthClient, "test-publishable-key"],
        ["backend-only session revocation", createLogoutClient, "test-secret-key"],
    ])("uses the correct key and disables client session management for %s", (_label, factory, key) => {
        const first = factory();
        const second = factory();
        expect(first).not.toBe(second);
        expect(createClient).toHaveBeenCalledTimes(2);
        expect(createClient).toHaveBeenCalledWith("https://supabase.invalid", key, {
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        });
    });

    it("never falls back to the privileged key when the publishable key is missing", () => {
        vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "");
        try {
            expect(() => createAuthClient()).toThrow("Supabase authentication is not configured.");
            expect(createClient).not.toHaveBeenCalled();
        } finally {
            vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
        }
    });

    it("requires a secret key for backend-only session revocation", () => {
        vi.stubEnv("SUPABASE_SECRET_KEY", "");
        try {
            expect(() => createLogoutClient()).toThrow("Supabase authentication is not configured.");
            expect(createClient).not.toHaveBeenCalled();
        } finally {
            vi.stubEnv("SUPABASE_SECRET_KEY", "test-secret-key");
        }
    });

    it("requires a Supabase URL", () => {
        vi.stubEnv("SUPABASE_URL", "");
        try {
            expect(() => createAuthClient()).toThrow("Supabase authentication is not configured.");
            expect(createClient).not.toHaveBeenCalled();
        } finally {
            vi.stubEnv("SUPABASE_URL", "https://supabase.invalid");
        }
    });
});
