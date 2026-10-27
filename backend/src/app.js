import express from "express";

// Create the Express application
const app = express();

// Allow the server to receive JSON data
app.use(express.json());

// Health check endpoint
app.get("/api/health", (req, res) => {
    res.status(200).json({ status: "ok" });
});

export default app;