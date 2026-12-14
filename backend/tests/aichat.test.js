import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createClient } from "@supabase/supabase-js";
import app from "../src/app.js";
import { COACH_TIMEOUT_MS, generateCoachReply } from "../src/gemini.js";

const { generateContent, construct } = vi.hoisted(() => ({ generateContent: vi.fn(), construct: vi.fn() }));
vi.mock("@google/genai", () => ({ GoogleGenAI: class {
  constructor(options) { construct(options); this.models = { generateContent }; }
} }));
const user = { id: "synthetic-coach-user" };
const message = { role: "user", text: "hello" };
const chat = (body = { messages: [message] }, token = "test-token") => {
  const pending = request(app).post("/api/chat");
  if (token) pending.set("Authorization", `Bearer ${token}`);
  return pending.send(body);
};
let getUser, logged;
beforeEach(() => {
  vi.stubEnv("GEMINI_API_KEY", "synthetic-test-key");
  vi.stubEnv("GOOGLE_API_KEY", ""); vi.stubEnv("GEMINI_MODEL", "");
  generateContent.mockReset(); construct.mockReset();
  generateContent.mockResolvedValue({ text: " A short fitness reply. " });
  getUser = vi.fn(async token => token === "test-token" ? { data: { user }, error: null } : { data: null, error: { code: "bad_jwt" } });
  createClient.mockImplementation(() => ({ auth: { getUser } }));
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("AI coach integration", () => {
  it("returns a real generated reply with the original model and correctly formatted messages", async () => {
    const response = await chat();
    expect(response.status).toBe(200); expect(response.body).toEqual({ reply: "A short fitness reply." });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(getUser).toHaveBeenCalledWith("test-token");
    const params = generateContent.mock.calls[0][0]; 
    expect(params.model).toBe("gemini-3.5-flash-lite");
    expect(params.contents).toEqual([{ role: "user", parts: [{ text: "hello" }] }]);
    expect(params.config.systemInstruction).toContain("fitness and nutrition coach");
    expect(construct.mock.calls[0][0].apiKey).toBe("synthetic-test-key");
  });
  it("supports assistant/content history and real optional fitness context, omitting a local welcome", async () => {
    const response = await chat({ messages: [{ role: "model", text: "Local welcome" }, message,
      { role: "assistant", content: "What is your goal?" }, { role: "user", text: "Build muscle" }], fitnessContext: { goal: "Build muscle" } });
    expect(response.status).toBe(200);
    expect(generateContent.mock.calls[0][0].contents.map(m => m.role)).toEqual(["user", "model", "user"]);
    expect(generateContent.mock.calls[0][0].config.systemInstruction).toContain('"goal":"Build muscle"');
  });
  it.each([undefined, "bad-token"])("requires a verified bearer token before calling Gemini: %s", async token => {
    const response = await chat({ messages: [message] }, token || null);
    expect(response.status).toBe(401); expect(generateContent).not.toHaveBeenCalled(); expect(construct).not.toHaveBeenCalled();
  });
  it("distinguishes an authentication outage from an invalid session", async () => {
    getUser.mockResolvedValue({ data: null, error: { status: 503 } });
    expect((await chat()).status).toBe(503); expect(generateContent).not.toHaveBeenCalled();
  });
  it.each(["", "your_gemini_api_key"])("returns explicit missing/placeholder-key diagnostics without breaking health: %s", async value => {
    vi.stubEnv("GEMINI_API_KEY", value);
    expect((await request(app).get("/api/health")).status).toBe(200);
    const response = await chat();
    expect(response.status).toBe(503); expect(response.body.code).toBe("COACH_NOT_CONFIGURED");
    expect(response.body.error).toContain("GEMINI_API_KEY"); expect(construct).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });
  it("supports the SDK's alternative key and an optional model override", async () => {
    vi.stubEnv("GEMINI_API_KEY", ""); vi.stubEnv("GOOGLE_API_KEY", "alternative-synthetic-key"); vi.stubEnv("GEMINI_MODEL", "test-model");
    expect((await chat()).status).toBe(200);
    expect(construct.mock.calls[0][0].apiKey).toBe("alternative-synthetic-key");
    expect(generateContent.mock.calls[0][0].model).toBe("test-model");
  });
  it.each([[400,503,"COACH_CONFIGURATION_ERROR"],[401,503,"COACH_CONFIGURATION_ERROR"],
    [402,503,"COACH_CONFIGURATION_ERROR"],[403,503,"COACH_CONFIGURATION_ERROR"],[404,503,"COACH_CONFIGURATION_ERROR"],
    [429,429,"COACH_RATE_LIMITED"],[500,502,"COACH_UPSTREAM_ERROR"],[503,502,"COACH_UPSTREAM_ERROR"],
    [504,504,"COACH_TIMEOUT"]])("maps upstream %i safely to %i/%s", async (upstream,status,code) => {
      generateContent.mockRejectedValue(Object.assign(new Error("PRIVATE_PROVIDER_DIAGNOSTIC"), { status: upstream }));
      const response = await chat();
      expect(response.status).toBe(status); expect(response.body.code).toBe(code);
      expect(JSON.stringify(response.body)).not.toContain("PRIVATE_PROVIDER_DIAGNOSTIC"); expect(logged).not.toHaveBeenCalled();
  });
  it("sanitizes an upstream network failure", async () => {
    generateContent.mockRejectedValue(new Error("PRIVATE_TRANSPORT_DETAILS"));
    const response = await chat(); expect(response.status).toBe(502); expect(response.body.code).toBe("COACH_UPSTREAM_ERROR");
    expect(JSON.stringify(response.body)).not.toContain("PRIVATE_TRANSPORT_DETAILS"); expect(logged).not.toHaveBeenCalled();
  });
  it.each([{}, { text: "" }, { text: "   " }])("handles empty or blocked output: %j", async output => {
    generateContent.mockResolvedValue(output); const response = await chat();
    expect(response.status).toBe(502); expect(response.body.code).toBe("COACH_EMPTY_REPLY");
  });
  it.each([{}, { messages: [] }, { messages: [null] }, { messages: [{ role: "system", text: "hi" }] },
    { messages: [{ role: "user", text: 10 }] }, { messages: [{ role: "user", text: " " }] },
    { messages: [{ role: "user", text: "a".repeat(4001) }] }, { messages: Array(21).fill(message) },
    { messages: [{ role: "model", text: "hi" }] }, { messages: [message], fitnessContext: [] }])("validates malformed payloads before Gemini %#", async body => {
    expect((await chat(body)).status).toBe(400); expect(generateContent).not.toHaveBeenCalled();
  });
  it("does not leak malformed JSON bodies or oversized requests", async () => {
    const malformed = await request(app).post("/api/chat").set("Content-Type", "application/json").send('{"PRIVATE_PROMPT":');
    expect(malformed.status).toBe(400); expect(malformed.body).toEqual({ error: "Invalid JSON request body." });
    const huge = await request(app).post("/api/chat").send({ messages: [{ role: "user", text: "x".repeat(110000) }] });
    expect(huge.status).toBe(413); expect(huge.body.error).toBe("Request body is too large.");
  });
  it("times out and aborts even if the SDK ignores cancellation", async () => {
    vi.useFakeTimers(); generateContent.mockImplementation(() => new Promise(() => {}));
    const pending = generateCoachReply({ messages: [message] });
    const outcome = expect(pending).rejects.toMatchObject({ status: 504, code: "COACH_TIMEOUT" });
    await vi.advanceTimersByTimeAsync(COACH_TIMEOUT_MS); await outcome;
    expect(generateContent.mock.calls[0][0].config.abortSignal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});
