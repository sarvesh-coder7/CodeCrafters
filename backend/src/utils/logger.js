const env = require("../config/env");

const SENSITIVE_KEY_PATTERN = /^(password|pass|otp|token|accessToken|refreshToken|secret|apiKey|authorization|cookie|sealed_session|sealedSession|smtpPassword|supabaseSecretKey|SUPABASE_SECRET_KEY|databaseUrl)$/i;
const SECRET_VALUE_PATTERNS = [
    /postgresql?:\/\/[^\s"'`]+/gi,
    /gsk_[A-Za-z0-9_-]{10,}/g,
    /AIza[A-Za-z0-9_-]{15,}/g,
    /xai-[A-Za-z0-9_-]{10,}/g,
    /sb_secret_[A-Za-z0-9_-]{10,}/g,
    /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    /Bearer\s+[A-Za-z0-9._-]+/gi
];

function redactString(value) {
    let output = String(value ?? "");
    for (const pattern of SECRET_VALUE_PATTERNS) {
        output = output.replace(pattern, "[REDACTED]");
    }
    return output;
}

function redactValue(value, depth = 0) {
    if (value === null || value === undefined) return value;
    if (depth > 4) return "[TRUNCATED]";
    if (typeof value === "string") return redactString(value);
    if (Array.isArray(value)) return value.map((item) => redactValue(item, depth + 1));
    if (typeof value === "object") {
        const sanitized = {};
        for (const [key, val] of Object.entries(value)) {
            sanitized[key] = SENSITIVE_KEY_PATTERN.test(key) ? "[REDACTED]" : redactValue(val, depth + 1);
        }
        return sanitized;
    }
    return value;
}

function formatLog(level, message, meta) {
    const timestamp = new Date().toISOString();
    const base = `[${timestamp}] [${level.toUpperCase()}] ${redactString(message)}`;
    if (meta !== undefined) {
        const safeMeta = redactValue(meta);
        return `${base} ${typeof safeMeta === "string" ? safeMeta : JSON.stringify(safeMeta)}`;
    }
    return base;
}

module.exports = {
    redactString,
    redactValue,
    info(message, meta) {
        if (env.nodeEnv !== "test") {
            console.log(formatLog("info", message, meta));
        }
    },
    warn(message, meta) {
        console.warn(formatLog("warn", message, meta));
    },
    error(message, meta) {
        console.error(formatLog("error", message, meta));
    }
};
