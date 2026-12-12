const { createClient } = require("@supabase/supabase-js");
const env = require("./env");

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

// Trusted server-side admin client for privileged operations only
const supabaseAdmin = createClient(
    safeUrl,
    safeSecretKey,
    clientOptions
);

function createUserClient(accessToken) {
    if (!env.supabase.url || !env.supabase.publishableKey || !accessToken) {
        const err = new Error("Authenticated Supabase user session is required.");
        err.statusCode = 401;
        throw err;
    }

    return createClient(env.supabase.url, env.supabase.publishableKey, {
        ...clientOptions,
        global: {
            headers: {
                Authorization: `Bearer ${accessToken}`
            }
        }
    });
}

async function checkSupabaseHealth() {
    if (!env.supabase.url || !env.supabase.secretKey) {
        return {
            connected: false,
            error: "Supabase Auth credentials are not configured."
        };
    }

    try {
        // Verify Supabase Auth API reachability (identity service only; app data lives in MySQL)
        const { error } = await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 1 });
        if (error) {
            return {
                connected: false,
                error: "Unable to reach Supabase Auth service."
            };
        }
        return {
            connected: true,
            role: "auth_identity"
        };
    } catch (_err) {
        return {
            connected: false,
            error: "Supabase Auth connection check failed."
        };
    }
}

module.exports = {
    supabase,
    supabaseAdmin,
    createUserClient,
    checkSupabaseHealth
};
