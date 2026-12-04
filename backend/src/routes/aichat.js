import { Router } from "express";
import { requireAuth } from "../auth.js";
import { coachFailure, generateCoachReply } from "../gemini.js";

const router = Router();
router.use((req, res, next) => { res.set("Cache-Control", "no-store"); next(); });
router.use(requireAuth);

router.post("/", async (req, res) => {
  const { messages, fitnessContext } = req.body ?? {};
  const invalid = () => res.status(400).json({ code: "INVALID_CHAT_REQUEST", error: "Provide 1-20 user/model messages with non-empty text (up to 4000 characters each), ending in a user message." });
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 20) return invalid();
  const normalized = [];
  for (const message of messages) {
    if (!message || typeof message !== "object") return invalid();
    const role = message.role === "assistant" ? "model" : message.role;
    const text = message.text ?? message.content;
    if (!["user", "model"].includes(role) || typeof text !== "string" || !text.trim() || text.length > 4000) return invalid();
    normalized.push({ role, text: text.trim() });
  }
  const firstUser = normalized.findIndex(message => message.role === "user");
  if (firstUser < 0 || normalized.at(-1).role !== "user" || normalized.reduce((n, m) => n + m.text.length, 0) > 20_000) return invalid();
  if (fitnessContext !== undefined && (fitnessContext === null || typeof fitnessContext !== "object" || Array.isArray(fitnessContext) || JSON.stringify(fitnessContext).length > 6000)) {
    return res.status(400).json({ code: "INVALID_CHAT_REQUEST", error: "fitnessContext must be a small JSON object." });
  }
  try {
    // The local welcome message is UI copy, not a preceding Gemini conversation.
    const reply = await generateCoachReply({ messages: normalized.slice(firstUser), fitnessContext });
    return res.json({ reply });
  } catch (error) {
    const failure = coachFailure(error);
    return res.status(failure.status).json({ code: failure.code, error: failure.message });
  }
});

export default router;
