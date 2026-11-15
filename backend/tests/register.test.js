import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import app from "../src/app.js";

const signUp = vi.fn();

beforeEach(() => {
    signUp.mockReset();
    signUp.mockResolvedValue({ data: {}, error: null });

    createClient.mockImplementation(() => ({
        auth: { signUp }
    }));
});

describe("POST /api/auth/register", () => {
    // Invalid requests should be rejected before contacting Supabase.
    it.each([
        ["missing fields", {}],
        ["non-string email", { email: 123, password: "abcdefgh" }],
        ["non-string password", { email: "test@example.com", password: 12345678 }],
        ["invalid email", { email: "invalid", password: "abcdefgh" }],
        ["short password", { email: "test@example.com", password: "abcdefg" }]
    ])("rejects %s", async (_description, body) => {
        const response = await request(app)
            .post("/api/auth/register")
            .send(body);

        expect(response.status).toBe(400);
        expect(createClient).not.toHaveBeenCalled();
        expect(signUp).not.toHaveBeenCalled();
    });

    it("accepts an eight-character password and trims the email", async () => {
        const response = await request(app)
            .post("/api/auth/register")
            .send({
                email: "  test@example.com  ",
                password: "abcdefgh"
            });

        expect(response.status).toBe(202);
        expect(signUp).toHaveBeenCalledExactlyOnceWith({
            email: "test@example.com",
            password: "abcdefgh"
        });
        expect(response.headers["cache-control"]).toBe("no-store");
    });

    it("preserves spaces in the password", async () => {
        await request(app)
            .post("/api/auth/register")
            .send({
                email: "test@example.com",
                password: " abcdefgh "
            });

        expect(signUp).toHaveBeenCalledWith({
            email: "test@example.com",
            password: " abcdefgh "
        });
    });

    it("returns the same response for an existing account", async () => {
        const body = {
            email: "test@example.com",
            password: "abcdefgh"
        };

        const first = await request(app)
            .post("/api/auth/register")
            .send(body);

        signUp.mockResolvedValueOnce({
            data: {},
            error: { code: "user_already_exists" }
        });

        const existing = await request(app)
            .post("/api/auth/register")
            .send(body);

        expect(existing.status).toBe(first.status);
        expect(existing.body).toEqual(first.body);
    });

    it("handles Supabase password-policy rejection", async () => {
        signUp.mockResolvedValueOnce({
            data: {},
            error: { code: "weak_password" }
        });

        const response = await request(app)
            .post("/api/auth/register")
            .send({ email: "test@example.com", password: "abcdefgh" });

        expect(response.status).toBe(400);
    });

    it("handles rate limits", async () => {
        signUp.mockResolvedValueOnce({
            data: {},
            error: { status: 429 }
        });

        const response = await request(app)
            .post("/api/auth/register")
            .send({ email: "test@example.com", password: "abcdefgh" });

        expect(response.status).toBe(429);
    });

    it("hides provider error details", async () => {
        signUp.mockResolvedValueOnce({
            data: {},
            error: { status: 500, message: "Private provider details" }
        });

        const response = await request(app)
            .post("/api/auth/register")
            .send({ email: "test@example.com", password: "abcdefgh" });

        expect(response.status).toBe(503);
        expect(response.body.error).toBe(
            "Authentication service unavailable. Please try again later."
        );
    });

    it("handles a network failure", async () => {
        signUp.mockRejectedValueOnce(new Error("Connection failed"));

        const response = await request(app)
            .post("/api/auth/register")
            .send({ email: "test@example.com", password: "abcdefgh" });

        expect(response.status).toBe(503);
    });
});