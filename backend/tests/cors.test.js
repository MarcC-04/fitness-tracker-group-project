import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";

const originalOrigins = process.env.CORS_ALLOWED_ORIGINS;
const localhost = "http://localhost:8081";
// Documentation-only addresses stand in for LAN hosts; no external requests occur.
const configuredOrigins = [localhost, "http://192.0.2.10:8081", "http://192.0.2.11:8081"];
const configuredValue = ` ${configuredOrigins.join(", ")}, , `;

async function loadApp(origins) {
    vi.stubEnv("CORS_ALLOWED_ORIGINS", origins);
    // The allowlist is read when app.js is imported, not per request.
    vi.resetModules();
    return (await import("../src/app.js")).default;
}

afterEach(() => {
    vi.stubEnv("CORS_ALLOWED_ORIGINS", originalOrigins);
    vi.resetModules();
});

describe("CORS origin allowlist", () => {
    it.each([undefined, ""])("permits default localhost when configuration is %s", async (origins) => {
        const app = await loadApp(origins);
        const response = await request(app).get("/api/health").set("Origin", localhost);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ status: "ok" });
        expect(response.headers["access-control-allow-origin"]).toBe(localhost);
    });

    it.each(configuredOrigins)("permits configured origin %s, trimming whitespace and empty entries", async (origin) => {
        const app = await loadApp(configuredValue);
        const response = await request(app).get("/api/health").set("Origin", origin);

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ status: "ok" });
        expect(response.headers["access-control-allow-origin"]).toBe(origin);
    });

    it.each(configuredOrigins)("permits login preflight from configured origin %s", async (origin) => {
        const app = await loadApp(configuredValue);
        const response = await request(app).options("/api/auth/login")
            .set("Origin", origin)
            .set("Access-Control-Request-Method", "POST")
            .set("Access-Control-Request-Headers", "content-type,authorization");

        expect(response.status).toBe(204);
        expect(response.headers["access-control-allow-origin"]).toBe(origin);
        expect(response.headers["access-control-allow-methods"].split(",")).toContain("POST");
        expect(response.headers["access-control-allow-headers"]).toBe("content-type,authorization");
    });

    describe.each([
        ["default", undefined],
        ["configured", configuredValue],
    ])("%s allowlist", (_label, origins) => {
        it.each([
            "http://unapproved.example:8081",
            "http://localhost:8081.unapproved.example",
            "http://192.0.2.10:8082",
        ])("does not grant CORS access to unapproved origin %s", async (origin) => {
            const app = await loadApp(origins);
            const response = await request(app).get("/api/health").set("Origin", origin);
            const preflight = await request(app).options("/api/auth/login")
                .set("Origin", origin)
                .set("Access-Control-Request-Method", "POST")
                .set("Access-Control-Request-Headers", "content-type");

            // CORS controls browser access; the health route still responds normally.
            expect(response.status).toBe(200);
            expect(response.body).toEqual({ status: "ok" });
            expect(response.headers).not.toHaveProperty("access-control-allow-origin");
            expect(preflight.headers).not.toHaveProperty("access-control-allow-origin");
        });
    });
});
