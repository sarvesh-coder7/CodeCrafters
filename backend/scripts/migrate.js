#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const { hasSupabaseConfig, checkSupabaseHealth } = require("../src/config/supabase");

const MIGRATIONS_DIR = path.resolve(__dirname, "../../supabase/migrations");

function listSupabaseMigrationFiles() {
    if (!fs.existsSync(MIGRATIONS_DIR)) return [];
    return fs
        .readdirSync(MIGRATIONS_DIR)
        .filter((file) => /^\d+_.*\.sql$/i.test(file))
        .sort();
}

async function main() {
    const files = listSupabaseMigrationFiles();
    console.log(`[migrate] Found ${files.length} Supabase migration file(s) in supabase/migrations/:`);
    for (const file of files) {
        console.log(`  - ${file}`);
    }

    if (!hasSupabaseConfig()) {
        console.error("[migrate] ERROR: SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY must be configured.");
        process.exitCode = 1;
        return;
    }

    const health = await checkSupabaseHealth();
    console.log(`[migrate] Supabase Auth connected: ${health.authConnected}`);
    console.log(`[migrate] Supabase Postgres connected: ${health.dbConnected}`);
    console.log(`[migrate] Schema ready: ${health.schemaReady}`);

    if (!health.schemaReady) {
        if (Array.isArray(health.missingTables) && health.missingTables.length > 0) {
            console.error(`[migrate] Missing tables: ${health.missingTables.join(", ")}`);
        }
        if (Array.isArray(health.missingFunctions) && health.missingFunctions.length > 0) {
            console.error(`[migrate] Missing functions: ${health.missingFunctions.join(", ")}`);
        }
        console.error("[migrate] Apply the forward-only SQL migrations in supabase/migrations/ via Supabase SQL Editor or Supabase CLI (`supabase db push`).");
        process.exitCode = 1;
        return;
    }

    console.log("[migrate] All required Supabase PostgreSQL tables and functions are verified ready.");
}

main().catch((err) => {
    console.error("[migrate] Verification failed:", err.message || err);
    process.exitCode = 1;
});
