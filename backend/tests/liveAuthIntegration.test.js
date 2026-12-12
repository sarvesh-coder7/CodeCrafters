const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const env = require("../src/config/env");
const { supabase, supabaseAdmin, checkSupabaseHealth } = require("../src/config/supabase");

test("Live Supabase Auth integration: reachability, password rejection, disposable user create/sign-in/getUser/refresh/update/delete lifecycle", async () => {
    if (!env.supabase.url || !env.supabase.publishableKey || !env.supabase.secretKey) {
        assert.fail("BLOCKED: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY are required for live Auth integration testing.");
    }

    const health = await checkSupabaseHealth();
    assert.equal(health.connected, true);

    const invalidTok = await supabase.auth.getUser("invalid.jwt.token");
    assert.ok(invalidTok.error);

    const testEmail = `briefready.liveauth.${Date.now()}@example.com`;
    const testPassword = `LiveAuth!${Date.now()}Aa`;
    let createdUserId = null;

    try {
        const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
            email: testEmail,
            password: testPassword,
            email_confirm: true,
            user_metadata: { full_name: "Live Auth Test", phone: "+15550001111", otp_verified: true }
        });
        assert.equal(createErr, null, createErr?.message || "createUser should succeed");
        assert.ok(created?.user?.id);
        createdUserId = created.user.id;

        // Wrong password must fail
        const badSignIn = await supabase.auth.signInWithPassword({
            email: testEmail,
            password: "WrongPassword123!"
        });
        assert.ok(badSignIn.error);
        assert.equal(badSignIn.data?.session, null);

        // Correct password succeeds and issues access + refresh tokens
        const goodSignIn = await supabase.auth.signInWithPassword({
            email: testEmail,
            password: testPassword
        });
        assert.equal(goodSignIn.error, null, goodSignIn.error?.message || "signInWithPassword should succeed");
        assert.ok(goodSignIn.data?.session?.access_token);
        assert.ok(goodSignIn.data?.session?.refresh_token);

        // Verify access token via supabase.auth.getUser
        const verifiedUser = await supabase.auth.getUser(goodSignIn.data.session.access_token);
        assert.equal(verifiedUser.error, null);
        assert.equal(verifiedUser.data.user.id, createdUserId);

        // Verify refresh rotation via supabase.auth.refreshSession
        const refreshed = await supabase.auth.refreshSession({
            refresh_token: goodSignIn.data.session.refresh_token
        });
        assert.equal(refreshed.error, null, refreshed.error?.message || "refreshSession should succeed");
        assert.ok(refreshed.data?.session?.access_token);

        // Update user metadata
        const updated = await supabaseAdmin.auth.admin.updateUserById(createdUserId, {
            user_metadata: { full_name: "Live Auth Updated", phone: "+15550002222", otp_verified: true }
        });
        assert.equal(updated.error, null);
        assert.equal(updated.data.user.user_metadata.full_name, "Live Auth Updated");
    } finally {
        if (createdUserId) {
            const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(createdUserId);
            assert.equal(delErr, null, delErr?.message || "Disposable test user deletion failed");
        }
    }
});
