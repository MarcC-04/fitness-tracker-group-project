import express from "express";
import cors from "cors";
import foodsRouter from "./routes/foods.js";
import foodLogsRouter from "./routes/foodLogs.js";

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

app.use("/api/foods", foodsRouter);
app.use("/api/food-logs", foodLogsRouter);

export default app;
