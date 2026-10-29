import express from "express";
import cors from "cors";

// Create the Express application
const app = express();

// Allow requests from the Expo Web development origin
app.use(cors({ origin: "http://localhost:8081" }));

// Allow the server to receive JSON data
app.use(express.json());

// Health check endpoint
app.get("/api/health", (req, res) => {
    res.status(200).json({ status: "ok" });
});

export default app;
