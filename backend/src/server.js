import app from "./app.js";

const PORT = process.env.PORT || 3000;

// Start the backend server and report startup errors accurately
app.listen(PORT, (error) => {
    if (error) {
        console.error(`Failed to start backend on port ${PORT}: ${error.message}`);
        process.exitCode = 1;
        return;
    }

    console.log(`Backend running at http://localhost:${PORT}`);
});
