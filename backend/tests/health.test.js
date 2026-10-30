import { describe, it, expect } from "vitest";
import request from "supertest";
import app from "../src/app.js";

describe("GET /api/health", () => {
    it("should return status 200 and an OK message", async () => {
        const response = await request(app).get("/api/health");

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ status: "ok" });
    });

    it("should allow requests from the Expo Web development origin", async () => {
        const response = await request(app)
            .get("/api/health")
            .set("Origin", "http://localhost:8081");

        expect(response.status).toBe(200);
        expect(response.body).toEqual({ status: "ok" });
        expect(response.headers["access-control-allow-origin"]).toBe(
            "http://localhost:8081"
        );
    });
});
