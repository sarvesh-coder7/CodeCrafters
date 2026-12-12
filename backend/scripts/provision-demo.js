const path = require("node:path");
const env = require("../src/config/env");
const { supabaseAdmin } = require("../src/config/supabase");

async function findUserByEmail(email) {
    let page = 1;
    const perPage = 200;
    while (page <= 10) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
        if (error) {
            throw new Error(`Unable to list Supabase Auth users: ${error.message}`);
        }
        const match = (data?.users || []).find((u) => String(u.email || "").toLowerCase() === email);
        if (match) return match;
        if (!data?.users || data.users.length < perPage) return null;
        page += 1;
    }
    return null;
}

async function main() {
    if (!env.demo.email || !env.demo.password) {
        console.error("[provision-demo] ERROR: Configure DEMO_ACCOUNT_EMAIL and DEMO_ACCOUNT_PASSWORD in backend/.env before provisioning.");
        process.exit(1);
    }
    if (!env.supabase.url || !env.supabase.secretKey) {
        console.error("[provision-demo] ERROR: Configure SUPABASE_URL and SUPABASE_SECRET_KEY in backend/.env.");
        process.exit(1);
    }

    const existing = await findUserByEmail(env.demo.email);
    const metadataPayload = {
        full_name: "Judge Demo Account",
        phone: "",
        otp_verified: true
    };
    const appMetadataPayload = {
        demo_account: true,
        role: "demo"
    };

    if (existing) {
        const { data, error } = await supabaseAdmin.auth.admin.updateUserById(existing.id, {
            password: env.demo.password,
            email_confirm: true,
            user_metadata: {
                ...(existing.user_metadata || {}),
                ...metadataPayload
            },
            app_metadata: {
                ...(existing.app_metadata || {}),
                ...appMetadataPayload
            }
        });
        if (error || !data?.user) {
            throw new Error(`Failed to update Judge Demo user: ${error?.message || "Unknown error"}`);
        }
        console.log(`[provision-demo] Updated verified Judge Demo user (${data.user.id}) cleanly.`);
    } else {
        const { data, error } = await supabaseAdmin.auth.admin.createUser({
            email: env.demo.email,
            password: env.demo.password,
            email_confirm: true,
            user_metadata: metadataPayload,
            app_metadata: appMetadataPayload
        });
        if (error || !data?.user) {
            throw new Error(`Failed to create Judge Demo user: ${error?.message || "Unknown error"}`);
        }
        console.log(`[provision-demo] Created verified Judge Demo user (${data.user.id}) cleanly.`);
    }
}

main().catch((err) => {
    console.error("[provision-demo] FAILED:", err.message);
    process.exit(1);
});
