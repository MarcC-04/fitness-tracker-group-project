
import express from "express";
import cors from "cors";

import workoutsRouter from "./routes/workouts.js"; 
import workoutTemplatesRouter from "./routes/workoutTemplates.js";
import registerRouter from "./routes/register.js";
import foodsRouter from "./routes/foods.js";
import foodLogsRouter from "./routes/foodLogs.js";
import foodPurchasesRouter from "./routes/foodPurchases.js";
import authRouter from "./routes/auth.js";
import profileRouter from "./routes/profile.js";
import chatRouter from "./routes/aichat.js";

// Create the Express application
const app = express();

// Allow configured frontend origins, defaulting to local web development.
const allowedOrigins = (
    process.env.CORS_ALLOWED_ORIGINS || "http://localhost:8081"
)
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
 
app.use(cors({ origin: allowedOrigins }));

// Allow the server to receive JSON data
app.use(express.json());

// Registration endpoint
app.use("/api/auth/register", registerRouter);

// Health check endpoint
app.get("/api/health", (req, res) => {
    res.status(200).json({ status: "ok" });
});

// Workout logging routes 
app.use("/api/workouts", workoutsRouter);
app.use("/api/workout-templates", workoutTemplatesRouter);

// Authentication routes
app.use("/api/auth", authRouter);
app.use("/api/profile", profileRouter);

// Food tracking routes
app.use("/api/foods", foodsRouter);
app.use("/api/food-logs", foodLogsRouter);
app.use("/api/food-purchases", foodPurchasesRouter);

//AI chat route
app.use("/api/chat", chatRouter);

// JSON parsing happens before the router. Avoid leaking parser diagnostics from
// auth, profile, food and purchase requests, which may contain sensitive request data.
app.use(["/api/auth", "/api/profile", "/api/foods", "/api/food-logs", "/api/food-purchases", "/api/workout-templates", "/api/chat"], (error, req, res, next) => {
    if (error.type === "entity.parse.failed") {
        return res.set("Cache-Control", "no-store").status(400).json({
            error: "Invalid JSON request body.",
        });
    }
    if (error.type === "entity.too.large") {
        return res.set("Cache-Control", "no-store").status(413).json({
            error: "Request body is too large.",
        });
    }
    next(error);
});

export default app;
