import express from "express";
import workoutsRouter from "./routes/workouts.js";

// Create the Express application
const app = express();

// Allow the server to receive JSON data
app.use(express.json());
app.use("/api/workouts", workoutsRouter);

// Health check endpoint
app.get("/api/health", (req, res) => {
    res.status(200).json({ status: "ok" });
});

export default app;
