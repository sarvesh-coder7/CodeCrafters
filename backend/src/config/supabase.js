const { createClient } = require("@supabase/supabase-js");
const env = require("./env");
const logger = require("../utils/logger");

function getSupabaseRuntimeConfig() {
    const url = String(process.env.SUPABASE_URL || env.supabase.url || "").trim();
    const publishableKey = String(
        process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        env.supabase.publishableKey ||
        ""
    ).trim();
    const secretKey = String(
        process.env.SUPABASE_SECRET_KEY ||
        process.env.SUPABASE_SERVICE_ROLE_KEY ||
        env.supabase.secretKey ||
        ""
    ).trim();

    return { url, publishableKey, secretKey };
}

function hasSupabaseConfig() {
    const cfg = getSupabaseRuntimeConfig();
    return Boolean(cfg.url && cfg.publishableKey && cfg.secretKey);
}

if (!env.supabase.url && env.nodeEnv !== "test") {
    console.warn("[supabase] Warning: SUPABASE_URL is missing in .env");
}
if (!env.supabase.publishableKey && env.nodeEnv !== "test") {
    console.warn("[supabase] Warning: SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) is missing in .env");
}
if (!env.supabase.secretKey && env.nodeEnv !== "test") {
    console.warn("[supabase] Warning: SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is missing in .env");
}

const clientOptions = {
    auth: {
        autoRefreshToken: false,
        persistSession: false
    }
};

const safeUrl = env.supabase.url || "https://unconfigured.invalid";
const safePublishableKey = env.supabase.publishableKey || "unconfigured-publishable-key";
const safeSecretKey = env.supabase.secretKey || "unconfigured-secret-key";

// Public/anon client for standard Supabase Auth operations — NEVER falls back to secretKey
const supabase = createClient(
    safeUrl,
    safePublishableKey,
    clientOptions
);

// Trusted server-side admin client for privileged operations only (e.g., OTP, user admin)
const supabaseAdmin = createClient(
    safeUrl,
    safeSecretKey,
    clientOptions
);

function createUserClient(accessToken) {
    const cfg = getSupabaseRuntimeConfig();
    if (!cfg.url || !cfg.publishableKey || !accessToken) {
        const err = new Error("Authenticated Supabase user session is required.");
        err.statusCode = 401;
        err.code = "UNAUTHORIZED";
        throw err;
    }

    return createClient(cfg.url, cfg.publishableKey, {
        ...clientOptions,
        global: {
            headers: {
                Authorization: `Bearer ${accessToken}`
            }
        }
    });
}

function getUserOrAdminClient(accessToken) {
    if (accessToken) {
        return createUserClient(accessToken);
    }
    const cfg = getSupabaseRuntimeConfig();
    if (cfg.url !== safeUrl || cfg.secretKey !== safeSecretKey) {
        if (!cfg.url || !cfg.secretKey) {
            const err = new Error("Persistent Supabase database configuration is missing. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY in backend environment variables.");
            err.statusCode = 503;
            err.code = "PERSISTENT_DB_UNCONFIGURED";
            throw err;
        }
        return createClient(cfg.url, cfg.secretKey, clientOptions);
    }
    return supabaseAdmin;
}

function classifySupabaseError(error, resourceName = "database table") {
    if (
        error &&
        error.statusCode &&
        error.code &&
        [
            "PERSISTENT_DB_UNCONFIGURED",
            "DB_MIGRATION_REQUIRED",
            "DUPLICATE_RECORD",
            "DB_CONNECTION_ERROR",
            "FORBIDDEN",
            "NOT_FOUND"
        ].includes(error.code)
    ) {
        return error;
    }

    const code = String(error?.code || "");
    const message = String(error?.message || error || "");
    const details = String(error?.details || "");
    const combined = `${message} ${details}`;

    if (
        code === "PGRST205" ||
        code === "PGRST202" ||
        code === "42P01" ||
        code === "42883" ||
        /could not find the (table|function)|schema cache|relation .* does not exist|function .* does not exist/i.test(combined)
    ) {
        const err = new Error(
            `Supabase schema is missing "${resourceName}". Apply the forward-only migrations in supabase/migrations/.`
        );
        err.statusCode = 503;
        err.code = "DB_MIGRATION_REQUIRED";
        return err;
    }

    if (code === "23505" || /duplicate key/i.test(combined)) {
        const err = new Error("A conflicting record already exists.");
        err.statusCode = 409;
        err.code = "DUPLICATE_RECORD";
        return err;
    }

    if (/CONVERSATION_NOT_FOUND/i.test(combined)) {
        const err = new Error("Conversation not found or access denied.");
        err.statusCode = 404;
        err.code = "NOT_FOUND";
        return err;
    }

    if (code === "42501" || /ACCESS_DENIED|row-level security policy/i.test(combined)) {
        const err = new Error("Access denied for this record.");
        err.statusCode = 403;
        err.code = "FORBIDDEN";
        return err;
    }

    if (
        ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ETIMEDOUT", "ECONNRESET", "FETCH_ERROR"].includes(code) ||
        /fetch failed|network|timeout|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Invalid API key|unconfigured\.invalid/i.test(combined)
    ) {
        logger.error("[supabase] Connection/network error", { code, message: logger.redactString(message) });
        const err = new Error("Unable to connect to the Supabase PostgreSQL database. Please verify Supabase configuration and try again.");
        err.statusCode = 503;
        err.code = "DB_CONNECTION_ERROR";
        return err;
    }

    const err = new Error("Database operation failed.");
    err.statusCode = error?.statusCode || 500;
    err.code = code || "DB_ERROR";
    return err;
}

async function checkSupabaseHealth() {
    const cfg = getSupabaseRuntimeConfig();
    if (!cfg.url || !cfg.publishableKey || !cfg.secretKey) {
        return {
            connected: false,
            authConnected: false,
            dbConnected: false,
            schemaReady: false,
            error: "Supabase credentials are not configured.",
            code: "PERSISTENT_DB_UNCONFIGURED"
        };
    }

    const admin = getUserOrAdminClient(null);
    const start = Date.now();
    let authConnected = false;

    try {
        const { error: authErr } = await admin.auth.admin.listUsers({ page: 1, perPage: 1 });
        if (!authErr) {
            authConnected = true;
        }
    } catch (_err) {
        authConnected = false;
    }

    try {
        const { data, error: dbErr } = await admin.rpc("check_supabase_schema_ready");
        if (dbErr) {
            const classified = classifySupabaseError(dbErr, "check_supabase_schema_ready");
            return {
                connected: false,
                authConnected,
                dbConnected: classified.code === "DB_MIGRATION_REQUIRED",
                schemaReady: false,
                error: classified.message,
                code: classified.code
            };
        }

        const row = Array.isArray(data) ? data[0] : data;
        const missingTables = Array.isArray(row?.missing_tables) ? row.missing_tables : [];
        const missingFunctions = Array.isArray(row?.missing_functions) ? row.missing_functions : [];
        const schemaReady = Boolean(row?.schema_ready) && missingTables.length === 0 && missingFunctions.length === 0;

        return {
            connected: authConnected && schemaReady,
            authConnected,
            dbConnected: true,
            schemaReady,
            latencyMs: Date.now() - start,
            ...(missingTables.length > 0 ? { missingTables } : {}),
            ...(missingFunctions.length > 0 ? { missingFunctions } : {}),
            ...(!authConnected ? { error: "Unable to reach Supabase Auth service.", code: "AUTH_UNAVAILABLE" } : {})
        };
    } catch (err) {
        const classified = classifySupabaseError(err, "supabase");
        return {
            connected: false,
            authConnected,
            dbConnected: false,
            schemaReady: false,
            error: classified.message,
            code: classified.code
        };
    }
}

module.exports = {
    getSupabaseRuntimeConfig,
    hasSupabaseConfig,
    supabase,
    supabaseAdmin,
    createUserClient,
    getUserOrAdminClient,
    classifySupabaseError,
    checkSupabaseHealth
};
