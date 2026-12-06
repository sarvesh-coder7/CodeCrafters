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

const supabaseUrl = process.env.SUPABASE_URL || "";
const supabasePublishableKey = process.env.SUPABASE_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || "";
const supabaseSecretKey = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

if (nodeEnv !== "test") {
    const missingSupabase = [];
    if (!supabaseUrl) missingSupabase.push("SUPABASE_URL");
    if (!supabasePublishableKey) missingSupabase.push("SUPABASE_PUBLISHABLE_KEY");
    if (!supabaseSecretKey) missingSupabase.push("SUPABASE_SECRET_KEY");
    if (missingSupabase.length > 0) {
        console.warn(`[env] Warning: Missing Supabase configuration (${missingSupabase.join(", ")}). Auth/profile endpoints require these variables.`);
    }
}

module.exports = {
    port: Number(process.env.PORT) || 5000,
    nodeEnv,
    frontendUrl: process.env.FRONTEND_URL || "http://localhost:5173",
    corsOrigin: process.env.CORS_ORIGIN
        ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim()).filter(Boolean)
        : defaultCorsOrigins,
    supabase: {
        url: supabaseUrl,
        publishableKey: supabasePublishableKey,
        secretKey: supabaseSecretKey,
        jwksUrl: process.env.SUPABASE_JWKS_URL || ""
    },
    databaseUrl: process.env.DATABASE_URL || path.resolve(__dirname, "../../data/briefready.db"),
    upload: {
        maxFileSizeBytes: 10 * 1024 * 1024, // 10 MB per file
        maxFiles: 10,
        maxTotalSizeBytes: 30 * 1024 * 1024 // 30 MB total request limit
    },
    ai: {
        primaryProvider: (process.env.AI_PRIMARY_PROVIDER || "groq").trim().toLowerCase(),
        fallbackProviders: (process.env.AI_FALLBACK_PROVIDERS || "gemini,astra,grok")
            .split(",")
            .map((p) => p.trim().toLowerCase())
            .filter(Boolean),
        timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 45000,
        maxRetries: process.env.AI_MAX_RETRIES !== undefined ? Number(process.env.AI_MAX_RETRIES) : 2,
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
    }
};
