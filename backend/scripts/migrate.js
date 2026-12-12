#!/usr/bin/env node
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../.env") });
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const mysqlConfig = require("../src/config/mysql");
const { runMigrations } = require("../src/db/migrator");

async function main() {
    if (!mysqlConfig.hasMysqlConfig()) {
        console.error("[migrate] ERROR: MYSQL_URL is not configured.");
        console.error("[migrate] Set MYSQL_URL in backend/.env or your environment variables before migrating.");
        process.exitCode = 1;
        return;
    }

    const summary = mysqlConfig.getMysqlSafeInfo();
    console.log(`[migrate] Connecting to MySQL (${summary.host}:${summary.port}/${summary.database}, tls=${summary.tlsEnabled})...`);

    const result = await runMigrations();
    console.log(`[migrate] Migrations complete. Applied: ${result.applied.length}, Already applied: ${result.skipped.length}.`);
    if (result.applied.length > 0) {
        console.log(`[migrate] Newly applied: ${result.applied.join(", ")}`);
    }
}

main()
    .catch((err) => {
        console.error("[migrate] Migration failed:", err.message || err);
        process.exitCode = 1;
    })
    .finally(async () => {
        await mysqlConfig.closePool().catch(() => {});
    });
