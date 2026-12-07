const { createClient } = require("@supabase/supabase-js");
const env = require("./env");

if (!env.supabase.url) {
    console.warn("[supabase] Warning: SUPABASE_URL is missing in .env");
}
if (!env.supabase.publishableKey) {
    console.warn("[supabase] Warning: SUPABASE_PUBLISHABLE_KEY (or SUPABASE_ANON_KEY) is missing in .env");
}
if (!env.supabase.secretKey) {
    console.warn("[supabase] Warning: SUPABASE_SECRET_KEY (or SUPABASE_SERVICE_ROLE_KEY) is missing in .env");
}

const clientOptions = {
    auth: {
        autoRefreshToken: false,
        persistSession: false
    }
};

// Public/anon client for standard Supabase Auth operations
const supabase = createClient(
    env.supabase.url,
    env.supabase.publishableKey || env.supabase.secretKey,
    clientOptions
);

// Trusted server-side admin client for privileged operations only
const supabaseAdmin = createClient(
    env.supabase.url,
    env.supabase.secretKey,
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
            error: "Supabase credentials are not configured."
        };
    }

    try {
        const { error } = await supabaseAdmin.from("profiles").select("id").limit(1);
        if (error) {
            return {
                connected: false,
                error: error.message
            };
        }
        return {
            connected: true
        };
    } catch (err) {
        return {
            connected: false,
            error: err.message
        };
    }
}

module.exports = {
    supabase,
    supabaseAdmin,
    createUserClient,
    checkSupabaseHealth
};
