const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const cookieParser = require("cookie-parser");

const env = require("./config/env");
require("./config/database");

const authRoutes = require("./routes/auth.routes");
const analysisRoutes = require("./routes/analysis.routes");
const historyRoutes = require("./routes/history.routes");
const { notFoundHandler, errorHandler } = require("./middleware/error.middleware");

const app = express();

app.use(
    helmet({
        contentSecurityPolicy: false
    })
);

app.use(
    cors({
        origin: env.corsOrigin,
        credentials: true
    })
);

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(cookieParser());

// Health check
app.get("/api/health", (_req, res) => {
    res.json({
        success: true,
        status: "ok",
        timestamp: new Date().toISOString()
    });
});

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api", analysisRoutes);
app.use("/api", historyRoutes);

// 404 for unknown API routes
app.use("/api/*", notFoundHandler);

// Serve existing frontend static files
const frontendRoot = path.resolve(__dirname, "../../");
app.use(express.static(frontendRoot));

// Centralized error handler
app.use(errorHandler);

if (require.main === module) {
    app.listen(env.port, () => {
        console.log(`BriefReady server running on http://localhost:${env.port}`);
    });
}

module.exports = app;
