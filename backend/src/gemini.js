import { GoogleGenAI } from "@google/genai";
import "dotenv/config";

export const COACH_TIMEOUT_MS = 20_000;

export class CoachError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = "CoachError";
    this.status = status;
    this.code = code;
  }
}

const SYSTEM_INSTRUCTION = `   
You are the in-app fitness and nutrition coach.
- Only answer questions related to fitness, exercise, recovery, wellness, and nutrition (including recipes and meal ideas).
- If a user asks for a recipe (e.g., chocolate chip cookies), provide a concise version and note macro or post-workout adjustments if helpful.
- If a user asks about anything outside fitness, health, or nutrition (e.g., coding, math, trivia, writing), decline in one brief sentence and redirect to their training or nutrition.
- Keep responses concise, practical, and formatted with short bullet points for easy reading on a phone.
`;

// Return only controlled diagnostics; SDK errors can contain credentials and prompts.
export function coachFailure(error) { 
  if (error instanceof CoachError) return error;
  const status = Number(error?.status ?? error?.code);
  if ([400, 401, 402, 403, 404].includes(status)) {
    return new CoachError(503, "COACH_CONFIGURATION_ERROR", "The coach's Gemini credentials, permissions or model need attention on the backend.");
  }
  if (status === 429) {
    return new CoachError(429, "COACH_RATE_LIMITED", "The coach's Gemini quota or rate limit has been reached. Please try again later.");
  }
  if ([408, 504].includes(status) || ["AbortError", "TimeoutError"].includes(error?.name)) {
    return new CoachError(504, "COACH_TIMEOUT", "The coach took too long to respond. Please try again.");
  }
  return new CoachError(502, "COACH_UPSTREAM_ERROR", "The coach service is unavailable right now. Please try again later.");
}

export async function generateCoachReply({ messages, fitnessContext }) {  
  // Match the SDK's environment precedence, but require a key explicitly rather 
  // than falling through to Google's unrelated default-credential discovery.
  const apiKey = process.env.GOOGLE_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || /^(?:your[_ -]|replace[_ -]|<)/i.test(apiKey)) {
    throw new CoachError(503, "COACH_NOT_CONFIGURED", "The AI coach is not configured. Set GEMINI_API_KEY on the backend.");
  }
  const controller = new AbortController();
  let timer;
  const deadline = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      reject(new CoachError(504, "COACH_TIMEOUT", "The coach took too long to respond. Please try again."));
      controller.abort();
    }, COACH_TIMEOUT_MS);
  });
  try {
    // Lazy initialization keeps the rest of the backend available without Gemini.
    const ai = new GoogleGenAI({ apiKey, vertexai: false,
      httpOptions: { timeout: COACH_TIMEOUT_MS, retryOptions: { attempts: 1 } } });
    const response = await Promise.race([ai.models.generateContent({
      model: process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite",
      contents: messages.map(({ role, text }) => ({ role, parts: [{ text }] })),
      config: {
        systemInstruction: `${SYSTEM_INSTRUCTION}\nCurrent User Fitness Context:\n${JSON.stringify(fitnessContext ?? {})}`,
        maxOutputTokens: 500,
        temperature: 0.7,
        abortSignal: controller.signal,
      },
    }), deadline]);
    const reply = response?.text;
    if (typeof reply !== "string" || !reply.trim()) {
      throw new CoachError(502, "COACH_EMPTY_REPLY", "The coach could not produce a reply. Please rephrase your question and try again.");
    }
    return reply.trim();
  } catch (error) {
    throw coachFailure(error);
  } finally {
    clearTimeout(timer);
  }
}
