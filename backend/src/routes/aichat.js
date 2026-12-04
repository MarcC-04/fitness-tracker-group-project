import { Router } from "express";
import { generateCoachReply } from "../gemini.js";

const router = Router();

router.post("/", async (req, res) => {
  try {
    const { messages, fitnessContext } = req.body ?? {};

    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: "Messages are required" });
    }

    const normalized = messages.map((message) => ({
      role: message.role === "assistant" ? "model" : message.role,
      text: message.text ?? message.content ?? "",
    }));

    const reply = await generateCoachReply({
      messages: normalized,
      fitnessContext,
    });

    return res.json({ reply });
  } catch (error) {
    console.error("Chat error:", error);
    return res.status(500).json({ error: "Unable to generate AI response" });
  }
});

export default router;