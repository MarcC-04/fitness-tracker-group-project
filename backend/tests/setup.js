import { beforeEach, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import { supabase } from "../src/supabase.js";

// No test uses real credentials or initializes a real Supabase client.
vi.stubEnv("SUPABASE_URL", "https://supabase.invalid");
vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "test-publishable-key");
vi.stubEnv("SUPABASE_SECRET_KEY", "test-secret-key");
vi.mock("@supabase/supabase-js", () => ({ createClient: vi.fn() }));
vi.mock("../src/supabase.js", () => ({
    supabase: { from: vi.fn(), rpc: vi.fn() },
}));

// Supertest uses local HTTP; block external fetch even while test modules load.
vi.stubGlobal("fetch", () => {
    throw new Error("External fetch calls are disabled in backend tests.");
});

beforeEach(() => {
    createClient.mockReset();
    createClient.mockImplementation(() => {
        throw new Error("Configure a mocked auth client for this test.");
    });
    supabase.from.mockReset();
    supabase.from.mockImplementation(() => {
        throw new Error("Configure a mocked database response for this test.");
    });
    supabase.rpc.mockReset();
    supabase.rpc.mockImplementation(() => {
        throw new Error("Configure a mocked database function response for this test.");
    });
});
