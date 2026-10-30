import express from "express";
import cors from "cors";
import registerRouter from "./routes/register.js";

// Create the Express application
const app = express();

// Allow requests from the Expo Web development origin
app.use(cors({ origin: "http://localhost:8081" }));

// Allow the server to receive JSON data
app.use(express.json());

// Registration endpoint
app.use("/api/register", registerRouter);

// Health check endpoint
app.get("/api/health", (req, res) => {
    res.status(200).json({ status: "ok" });
});

export default app;
