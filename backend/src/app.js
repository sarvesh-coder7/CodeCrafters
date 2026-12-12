const fs = require("fs");
const path = require("path");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const cookieParser = require("cookie-parser");

const env = require("./config/env");
const db = require("./config/database");
const { checkSupabaseHealth } = require("./config/supabase");
const { getAiHealth } = require("./ai/providerManager");
const { isSmtpConfigured, verifySmtpConnection } = require("./services/emailService");
const { csrfProtection } = require("./middleware/csrf.middleware");
const { apiLimiter } = require("./middleware/rateLimiters");
const { requestContextMiddleware } = require("./middleware/requestContext");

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
        contentSecurityPolicy: {
            directives: {
                defaultSrc: ["'self'"],
                scriptSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'"],
                imgSrc: ["'self'", "data:", "blob:"],
                connectSrc: ["'self'", ...(Array.isArray(env.corsOrigin) ? env.corsOrigin : [env.corsOrigin])],
                fontSrc: ["'self'", "data:"],
                objectSrc: ["'none'"],
                frameAncestors: ["'none'"],
                baseUri: ["'self'"],
                formAction: ["'self'"],
                upgradeInsecureRequests: env.nodeEnv === "production" ? [] : null
            }
        }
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
app.use(requestContextMiddleware);

app.use("/api", apiLimiter);
app.use("/api", csrfProtection);

// Fast liveness probe (no external DB or SMTP dependencies)
app.get("/api/health/live", (_req, res) => {
    res.json({
        success: true,
        status: "live",
        timestamp: new Date().toISOString()
    });
});

function sanitizeDbHealthPayload(supabaseStatus = {}) {
    const safe = {
        mode: "supabase",
        connected: Boolean(supabaseStatus.connected),
        authConnected: Boolean(supabaseStatus.authConnected),
        dbConnected: Boolean(supabaseStatus.dbConnected),
        schemaReady: Boolean(supabaseStatus.schemaReady)
    };
    if (supabaseStatus.latencyMs !== undefined) safe.latencyMs = supabaseStatus.latencyMs;
    if (Array.isArray(supabaseStatus.missingTables) && supabaseStatus.missingTables.length > 0) {
        safe.missingTables = supabaseStatus.missingTables;
    }
    if (Array.isArray(supabaseStatus.missingFunctions) && supabaseStatus.missingFunctions.length > 0) {
        safe.missingFunctions = supabaseStatus.missingFunctions;
    }
    if (supabaseStatus.error) safe.error = supabaseStatus.error;
    if (supabaseStatus.code) safe.code = supabaseStatus.code;
    return safe;
}

// Database readiness probe (does not block on SMTP)
app.get("/api/health/ready", async (_req, res) => {
    let dbMode;
    try {
        dbMode = db.getDatabaseMode();
    } catch (err) {
        return res.status(503).json({
            success: false,
            status: "not_ready",
            database: {
                mode: "invalid",
                connected: false,
                error: err.message
            },
            timestamp: new Date().toISOString()
        });
    }

    if (dbMode === "sqlite") {
        return res.json({
            success: true,
            status: "ready",
            database: {
                mode: "sqlite",
                connected: true
            },
            timestamp: new Date().toISOString()
        });
    }

    if (dbMode === "unconfigured") {
        return res.status(503).json({
            success: false,
            status: "not_ready",
            database: {
                mode: "unconfigured",
                connected: false,
                error: "Supabase credentials are not configured."
            },
            timestamp: new Date().toISOString()
        });
    }

    const supabaseStatus = await checkSupabaseHealth();
    const isReady = Boolean(supabaseStatus.dbConnected && supabaseStatus.schemaReady !== false);
    return res.status(isReady ? 200 : 503).json({
        success: isReady,
        status: isReady ? "ready" : "not_ready",
        database: sanitizeDbHealthPayload(supabaseStatus),
        timestamp: new Date().toISOString()
    });
});

// Overall health overview (non-blocking by default; pass ?deep=true to verify SMTP)
app.get("/api/health", async (req, res) => {
    const deep = req.query.deep === "true" || req.query.includeSmtp === "true";
    let dbMode = "unconfigured";
    try {
        dbMode = db.getDatabaseMode();
    } catch (_err) {
        dbMode = "invalid";
    }

    const supabaseStatus = dbMode === "supabase"
        ? sanitizeDbHealthPayload(await checkSupabaseHealth())
        : (dbMode === "sqlite"
            ? { mode: "sqlite", connected: true, authConnected: true, dbConnected: true, schemaReady: true }
            : { mode: "unconfigured", connected: false, authConnected: false, dbConnected: false, schemaReady: false, error: "Supabase credentials are not configured." });
    const smtpStatus = deep
        ? await verifySmtpConnection()
        : { configured: isSmtpConfigured(), checked: false, skipped: true };

    const isHealthy = Boolean(
        dbMode === "sqlite"
            ? true
            : (supabaseStatus.dbConnected && supabaseStatus.schemaReady !== false)
    );

    res.json({
        success: true,
        message: "BriefReady backend is running",
        status: isHealthy ? "healthy" : "degraded",
        databaseMode: dbMode,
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
