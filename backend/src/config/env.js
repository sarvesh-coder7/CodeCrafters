const path = require("path");
const crypto = require("crypto");
const dotenv = require("dotenv");

// Load .env from project root first, then backend/.env if present
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env") });

const nodeEnv = process.env.NODE_ENV || "development";

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
    if (nodeEnv === "production") {
        throw new Error("JWT_SECRET environment variable is required in production.");
    }
    // Ephemeral dev secret so the server can start in local dev without .env
    jwtSecret = crypto.randomBytes(32).toString("hex");
    console.warn("[env] Warning: JWT_SECRET not set. Using an ephemeral development secret.");
}

module.exports = {
    port: Number(process.env.PORT) || 5000,
    nodeEnv,
    corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5000",
    jwtSecret,
    databaseUrl: process.env.DATABASE_URL || path.resolve(__dirname, "../../data/briefready.db"),
    upload: {
        maxFileSizeBytes: 10 * 1024 * 1024, // 10 MB per file
        maxFiles: 10,
        maxTotalSizeBytes: 30 * 1024 * 1024 // 30 MB total request limit
    },
    ai: {
        timeoutMs: Number(process.env.AI_TIMEOUT_MS) || 45000,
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
        }
    }
};
