import { GoogleGenAI } from "@google/genai";
import "dotenv/config";

// Reads GEMINI_API_KEY automatically from process.env
const ai = new GoogleGenAI();

const SYSTEM_INSTRUCTION = `
You are the in-app fitness and nutrition coach.
- Only answer questions related to fitness, exercise, recovery, wellness, and nutrition (including recipes and meal ideas).
- If a user asks for a recipe (e.g., chocolate chip cookies), provide a concise version and note macro or post-workout adjustments if helpful.
- If a user asks about anything outside fitness, health, or nutrition (e.g., coding, math, trivia, writing), decline in one brief sentence and redirect to their training or nutrition.
- Keep responses concise, practical, and formatted with short bullet points for easy reading on a phone.
`;

export async function generateCoachReply({ messages, fitnessContext }) {
  const contextualInstruction = `
${SYSTEM_INSTRUCTION}

Current User Fitness Context:
${JSON.stringify(fitnessContext ?? {}, null, 2)}
`;

  const contents = messages.map((msg) => ({
    role: msg.role, // "user" or "model"
    parts: [{ text: msg.text }],
  }));

  const response = await ai.models.generateContent({
    model: "gemini-3.5-flash-lite",
    contents,
    config: {
      systemInstruction: contextualInstruction,
      maxOutputTokens: 500,
      temperature: 0.7,
    },
  });

  return response.text;
}