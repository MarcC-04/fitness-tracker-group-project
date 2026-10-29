import { beforeEach, vi } from "vitest";
import { supabase } from "../src/supabase.js";

// Replace the database module before the app is imported, including in health tests.
// The real client is never initialized and no Supabase credentials are needed.
vi.mock("../src/supabase.js", () => ({
    supabase: { from: vi.fn() },
}));

// Supertest uses local HTTP; block external fetch even while test modules load.
vi.stubGlobal("fetch", () => {
    throw new Error("External fetch calls are disabled in backend tests.");
});

beforeEach(() => {
    supabase.from.mockReset();
    supabase.from.mockImplementation(() => {
        throw new Error("Configure a mocked database response for this test.");
    });
});
