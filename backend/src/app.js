const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const cookieParser = require("cookie-parser");

const env = require("./config/env");
require("./config/database");
const { checkSupabaseHealth } = require("./config/supabase");
const { getAiHealth } = require("./ai/providerManager");
const { verifySmtpConnection } = require("./services/emailService");

const authRoutes = require("./routes/auth.routes");
const userRoutes = require("./routes/user.routes");
const chatRoutes = require("./routes/chat.routes");
const analysisRoutes = require("./routes/analysis.routes");
const analyzerRoutes = require("./routes/analyzer.routes");
const historyRoutes = require("./routes/history.routes");
const notFoundHandler = require("./middleware/notFound.middleware");
const { errorHandler } = require("./middleware/error.middleware");

const app = express();

// Trust Vercel / reverse-proxy headers so rate limiting and req.secure work in production
app.set("trust proxy", 1);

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

if (env.nodeEnv !== "test") {
    app.use(morgan("dev"));
}

app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(cookieParser());

// Health check with live Supabase and SMTP diagnostics
app.get("/api/health", async (_req, res) => {
    const [supabaseStatus, smtpStatus] = await Promise.all([
        checkSupabaseHealth(),
        verifySmtpConnection()
    ]);
    res.json({
        success: true,
        message: "BriefReady backend is running",
        status: supabaseStatus.connected ? "healthy" : "degraded",
        supabase: supabaseStatus,
        smtp: smtpStatus,
        timestamp: new Date().toISOString()
    });
});

// AI Provider configuration health (no costly generation calls, no secret exposure)
app.get("/api/ai/health", (_req, res) => {
    const aiHealth = getAiHealth();
    res.json({
        success: true,
        ...aiHealth,
        timestamp: new Date().toISOString()
    });
});

// API Routes
app.use("/api/auth", authRoutes);
app.use("/api/users", userRoutes);
app.use("/api/chats", chatRoutes);
app.use("/api/analyzer", analyzerRoutes);
app.use("/api", analysisRoutes);
app.use("/api", historyRoutes);

// 404 for unknown API routes
app.use("/api/*", notFoundHandler);

// Serve built frontend if present, falling back to source frontend/
const frontendCandidates = [
    path.resolve(__dirname, "../../frontend/dist"),
    path.resolve(__dirname, "../../dist"),
    path.resolve(__dirname, "../../frontend")
];
const frontendRoot = frontendCandidates.find((p) => fs.existsSync(p)) || frontendCandidates[2];
app.use(express.static(frontendRoot));

// Centralized error handler
app.use(errorHandler);

module.exports = app;
