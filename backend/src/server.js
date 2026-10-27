import app from "./app.js";

const PORT = 3000;

// Start the backend server
app.listen(PORT, () => {
    console.log(`Backend running at http://localhost:${PORT}`);
});