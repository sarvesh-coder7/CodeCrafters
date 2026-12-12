const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");

// Load backend/.env first (authoritative), then root .env as fallback
const backendEnvPath = path.resolve(__dirname, "../../.env");
const rootEnvPath = path.resolve(__dirname, "../../../.env");

if (fs.existsSync(backendEnvPath)) {
    dotenv.config({ path: backendEnvPath });
}
if (fs.existsSync(rootEnvPath)) {
    dotenv.config({ path: rootEnvPath });
}

const nodeEnv = process.env.NODE_ENV || "development";
const defaultCorsOrigins = [
    "http://localhost:5173",
    "http://127.0.0.1:5173",
    "http://localhost:5000",
    "http://127.0.0.1:5000"
];

if (process.env.FRONTEND_URL && !defaultCorsOrigins.includes(process.env.FRONTEND_URL.trim())) {
    defaultCorsOrigins.push(process.env.FRONTEND_URL.trim());
}
if (process.env.VERCEL_URL) {
    defaultCorsOrigins.push(`https://${process.env.VERCEL_URL.trim()}`);
}
if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    defaultCorsOrigins.push(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL.trim()}`);
}

const supabaseUrl = process.env.SUPABASE_URL || "";
const supabasePublishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

const smtpHost = process.env.SMTP_HOST || "";
const smtpPort = Number(process.env.SMTP_PORT) || 587;
const smtpUser = process.env.SMTP_USER || "";
const smtpPassword = (process.env.SMTP_PASSWORD || "").replace(/\s+/g, "");
const senderEmail = process.env.SENDER_EMAIL || smtpUser || "";
const senderName = (process.env.SENDER_NAME || "BriefReady").replace(/^["']|["']$/g, "");

if (nodeEnv !== "test") {
    if (!String(process.env.MYSQL_URL || "").trim()) {
        console.warn("[env] Warning: Missing MYSQL_URL. Persistent MySQL storage requires MYSQL_URL to be configured.");
    }

    const missingSupabase = [];
    if (!supabaseUrl) missingSupabase.push("SUPABASE_URL");
    if (!supabasePublishableKey) missingSupabase.push("SUPABASE_PUBLISHABLE_KEY");
    if (!supabaseSecretKey) missingSupabase.push("SUPABASE_SECRET_KEY");
    if (missingSupabase.length > 0) {
        console.warn(`[env] Warning: Missing Supabase Auth configuration (${missingSupabase.join(", ")}). Auth identity endpoints require these variables.`);
    }

    const missingSmtp = [];
    if (!smtpHost) missingSmtp.push("SMTP_HOST");
    if (!smtpUser) missingSmtp.push("SMTP_USER");
    if (!smtpPassword) missingSmtp.push("SMTP_PASSWORD");
    if (missingSmtp.length > 0) {
        console.warn(`[env] Warning: Missing SMTP configuration (${missingSmtp.join(", ")}). Email OTP verification requires these variables.`);
    }
}

module.exports = {
    port: Number(process.env.PORT) || 5000,
    nodeEnv,
    frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
    corsOrigin: process.env.CORS_ORIGIN
        ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean)
        : defaultCorsOrigins,
    mysql: {
        url: process.env.MYSQL_URL || "",
        poolLimit: Number(process.env.MYSQL_POOL_LIMIT) || 10,
        connectTimeoutMs: Number(process.env.MYSQL_CONNECT_TIMEOUT_MS) || 10000,
        queryTimeoutMs: Number(process.env.MYSQL_QUERY_TIMEOUT_MS) || 15000,
        ssl: process.env.MYSQL_SSL || "",
        sslCa: process.env.MYSQL_SSL_CA || ""
    },
    supabase: {
        url: supabaseUrl,
        publishableKey: supabasePublishableKey,
        secretKey: supabaseSecretKey,
        jwksUrl: process.env.SUPABASE_JWKS_URL || ""
    },
    smtp: {
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        user: smtpUser,
        password: smtpPassword,
        senderEmail,
        senderName
    },
    databaseUrl: process.env.DATABASE_URL || path.resolve(__dirname, "../../data/briefready.db"),
    upload: {
        maxFileSizeBytes: 10 * 1024 * 1024, // 10 MB per file
        maxFiles: 10,
        maxTotalSizeBytes: 30 * 1024 * 1024 // 30 MB total request limit
    },
    ai: {
        primaryProvider: (process.env.AI_PRIMARY_PROVIDER || "gemini").trim().toLowerCase(),
        fallbackProviders: (process.env.AI_FALLBACK_PROVIDERS || "groq,astra,grok")
            .split(",")
            .map((p) => p.trim().toLowerCase())
            .filter(Boolean),
        timeoutMs: Math.min(Math.max(2000, Number(process.env.AI_TIMEOUT_MS) || 18000), 45000),
        totalDeadlineMs: Math.min(Math.max(5000, Number(process.env.AI_TOTAL_DEADLINE_MS) || 40000), 55000),
        maxRetries: process.env.AI_MAX_RETRIES !== undefined ? Math.min(Math.max(0, Number(process.env.AI_MAX_RETRIES)), 2) : 1,
        astra: {
            apiKey: process.env.ASTRA_API_KEY || "",
            baseUrl: process.env.ASTRA_BASE_URL || "",
            model: process.env.ASTRA_MODEL || ""
        },
        gemini: {
            apiKey: process.env.GEMINI_API_KEY || "",
            model: process.env.GEMINI_MODEL || "gemini-2.5-flash"
        },
        grok: {
            apiKey: process.env.GROK_API_KEY || "",
            baseUrl: process.env.GROK_BASE_URL || "https://api.x.ai/v1",
            model: process.env.GROK_MODEL || "grok-3-mini"
        },
        groq: {
            apiKey: process.env.GROQ_API_KEY || "",
            baseUrl: process.env.GROQ_BASE_URL || "https://api.groq.com/openai/v1",
            model: process.env.GROQ_MODEL || "openai/gpt-oss-120b"
        }
    },
    demo: {
        enabled: String(process.env.DEMO_LOGIN_ENABLED || "").trim().toLowerCase() === "true",
        email: String(process.env.DEMO_ACCOUNT_EMAIL || "").trim().toLowerCase(),
        password: String(process.env.DEMO_ACCOUNT_PASSWORD || "")
    }
};
