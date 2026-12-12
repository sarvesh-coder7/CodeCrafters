const fs = require("fs");
const mysql = require("mysql2/promise");
const env = require("./env");
const logger = require("../utils/logger");

const REQUIRED_TABLES = [
    "profiles",
    "otp_challenges",
    "chat_conversations",
    "chat_messages",
    "brief_analyses",
    "checklist_items",
    "analysis_idempotency"
];

let poolInstance = null;
let poolUrlSignature = "";

function getRawMysqlUrl() {
    return String(process.env.MYSQL_URL || env.mysql?.url || "").trim();
}

function hasMysqlConfig() {
    return Boolean(getRawMysqlUrl());
}

function getQueryTimeoutMs() {
    return env.mysql?.queryTimeoutMs || 15000;
}

function isLocalHostname(hostname) {
    const clean = String(hostname || "").trim().toLowerCase();
    return clean === "localhost" || clean === "127.0.0.1" || clean === "::1";
}

function parseMysqlConnectionOptions(rawUrl = getRawMysqlUrl()) {
    if (!rawUrl) {
        const err = new Error("MySQL database configuration is missing. Configure MYSQL_URL.");
        err.statusCode = 503;
        err.code = "MYSQL_UNCONFIGURED";
        throw err;
    }

    let parsed;
    try {
        parsed = new URL(rawUrl);
    } catch (_err) {
        const err = new Error("MYSQL_URL is invalid. Use format mysql://user:password@host:port/database");
        err.statusCode = 503;
        err.code = "MYSQL_INVALID_URL";
        throw err;
    }

    if (!["mysql:", "mysqls:"].includes(parsed.protocol)) {
        const err = new Error("MYSQL_URL must use the mysql:// or mysqls:// protocol.");
        err.statusCode = 503;
        err.code = "MYSQL_INVALID_URL";
        throw err;
    }

    const host = parsed.hostname || "127.0.0.1";
    const port = Number(parsed.port) || 3306;
    const database = decodeURIComponent(String(parsed.pathname || "").replace(/^\/+/, ""));
    if (!database) {
        const err = new Error("MYSQL_URL must include a database name.");
        err.statusCode = 503;
        err.code = "MYSQL_INVALID_URL";
        throw err;
    }

    const user = decodeURIComponent(parsed.username || "");
    const password = decodeURIComponent(parsed.password || "");

    const sslParam = String(
        parsed.searchParams.get("ssl") ||
        parsed.searchParams.get("ssl-mode") ||
        parsed.searchParams.get("sslmode") ||
        process.env.MYSQL_SSL ||
        ""
    ).trim().toLowerCase();

    let ssl;
    const explicitDisable = sslParam === "false" || sslParam === "0" || sslParam === "disabled";
    const explicitEnable = parsed.protocol === "mysqls:" || ["true", "1", "required", "require", "verify_ca", "verify_identity", "preferred"].includes(sslParam);

    if (!explicitDisable && (explicitEnable || !isLocalHostname(host))) {
        const sslCaRaw = String(process.env.MYSQL_SSL_CA || env.mysql?.sslCa || "").trim();
        let caContent;
        if (sslCaRaw) {
            if (sslCaRaw.includes("BEGIN CERTIFICATE")) {
                caContent = sslCaRaw.replace(/\\n/g, "\n");
            } else if (fs.existsSync(sslCaRaw)) {
                caContent = fs.readFileSync(sslCaRaw, "utf8");
            }
        }
        const rejectUnauthorized = sslParam === "verify_ca" || sslParam === "verify_identity" || Boolean(caContent);
        ssl = {
            minVersion: "TLSv1.2",
            rejectUnauthorized,
            ...(caContent ? { ca: caContent } : {})
        };
    }

    const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
    const explicitPoolLimit = Number(process.env.MYSQL_POOL_LIMIT || 0);
    const configuredLimit = explicitPoolLimit || (isServerless ? 5 : (Number(env.mysql?.poolLimit) || 10));

    return {
        host,
        port,
        user,
        password,
        database,
        waitForConnections: true,
        connectionLimit: Math.min(Math.max(1, configuredLimit), 50),
        maxIdle: isServerless ? 2 : Math.min(configuredLimit, 5),
        idleTimeout: 60000,
        queueLimit: 0,
        connectTimeout: Number(process.env.MYSQL_CONNECT_TIMEOUT_MS || env.mysql?.connectTimeoutMs) || 10000,
        enableKeepAlive: true,
        keepAliveInitialDelay: 10000,
        charset: "utf8mb4",
        timezone: "Z",
        supportBigNumbers: true,
        ...(ssl ? { ssl } : {})
    };
}

function getMysqlSafeInfo() {
    if (!hasMysqlConfig()) {
        return { configured: false, host: null, port: null, database: null, tlsEnabled: false };
    }
    try {
        const opts = parseMysqlConnectionOptions();
        return {
            configured: true,
            host: opts.host,
            port: opts.port,
            database: opts.database,
            tlsEnabled: Boolean(opts.ssl)
        };
    } catch (_err) {
        return {
            configured: true,
            host: "invalid",
            port: null,
            database: null,
            tlsEnabled: false
        };
    }
}

function getPool() {
    const rawUrl = getRawMysqlUrl();
    if (!rawUrl) {
        const err = new Error("MySQL database configuration is missing. Configure MYSQL_URL.");
        err.statusCode = 503;
        err.code = "MYSQL_UNCONFIGURED";
        throw err;
    }

    if (poolInstance && poolUrlSignature === rawUrl) {
        return poolInstance;
    }

    if (poolInstance && poolUrlSignature !== rawUrl) {
        const stale = poolInstance;
        poolInstance = null;
        stale.end().catch(() => {});
    }

    const options = parseMysqlConnectionOptions(rawUrl);
    poolInstance = mysql.createPool(options);
    poolUrlSignature = rawUrl;
    return poolInstance;
}

async function closePool() {
    if (poolInstance) {
        const pool = poolInstance;
        poolInstance = null;
        poolUrlSignature = "";
        await pool.end();
    }
}

function classifyMysqlError(error, resourceName = "database table") {
    if (error && error.statusCode && error.code && ["MYSQL_UNCONFIGURED", "MYSQL_INVALID_URL", "DB_MIGRATION_REQUIRED", "DUPLICATE_RECORD", "DB_CONNECTION_ERROR"].includes(error.code)) {
        return error;
    }

    const code = String(error?.code || "");
    const errno = Number(error?.errno || 0);
    const message = String(error?.message || error || "");

    if (code === "ER_NO_SUCH_TABLE" || errno === 1146 || /doesn't exist/i.test(message)) {
        const err = new Error(
            `MySQL schema is missing "${resourceName}". Run \`npm run migrate\` to apply backend/migrations/001_initial_mysql_schema.sql.`
        );
        err.statusCode = 503;
        err.code = "DB_MIGRATION_REQUIRED";
        return err;
    }

    if (code === "ER_DUP_ENTRY" || errno === 1062 || /duplicate entry/i.test(message)) {
        const err = new Error("A conflicting record already exists.");
        err.statusCode = 409;
        err.code = "DUPLICATE_RECORD";
        return err;
    }

    if (
        [
            "ECONNREFUSED",
            "ENOTFOUND",
            "EHOSTUNREACH",
            "ETIMEDOUT",
            "ECONNRESET",
            "EPIPE",
            "PROTOCOL_CONNECTION_LOST",
            "PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR",
            "PROTOCOL_SEQUENCE_TIMEOUT",
            "ER_ACCESS_DENIED_ERROR",
            "ER_DBACCESS_DENIED_ERROR",
            "ER_BAD_DB_ERROR"
        ].includes(code) ||
        /connect|timeout|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|Access denied/i.test(message)
    ) {
        logger.error("[mysql] Connection/network error", { code, errno, message: logger.redactString(message) });
        const err = new Error("Unable to connect to the persistent MySQL database. Please verify MYSQL_URL and try again.");
        err.statusCode = 503;
        err.code = "DB_CONNECTION_ERROR";
        return err;
    }

    const err = new Error("Database operation failed.");
    err.statusCode = error?.statusCode || 500;
    err.code = code || "DB_ERROR";
    return err;
}

async function query(sql, params = [], { timeoutMs = getQueryTimeoutMs(), resourceName = "mysql" } = {}) {
    const pool = getPool();
    try {
        const [rows] = await pool.query({ sql, values: params, timeout: timeoutMs });
        return rows;
    } catch (err) {
        throw classifyMysqlError(err, resourceName);
    }
}

async function withTransaction(workFn, { resourceName = "mysql transaction" } = {}) {
    const pool = getPool();
    let conn;
    try {
        conn = await pool.getConnection();
        await conn.beginTransaction();

        const tx = {
            async query(sql, params = []) {
                const [rows] = await conn.query({
                    sql,
                    values: params,
                    timeout: getQueryTimeoutMs()
                });
                return rows;
            }
        };

        const result = await workFn(tx);
        await conn.commit();
        return result;
    } catch (err) {
        if (conn) {
            await conn.rollback().catch(() => {});
        }
        throw err?.statusCode ? err : classifyMysqlError(err, resourceName);
    } finally {
        if (conn) {
            conn.release();
        }
    }
}

function parseJsonColumn(value, fallback = null) {
    if (value === null || value === undefined || value === "") return fallback;
    if (typeof value === "object") return value;
    try {
        return JSON.parse(value);
    } catch (_err) {
        return fallback;
    }
}

async function checkMysqlHealth() {
    if (!hasMysqlConfig()) {
        return {
            connected: false,
            schemaReady: false,
            error: "MYSQL_URL is not configured."
        };
    }

    const info = getMysqlSafeInfo();
    const start = Date.now();
    try {
        const pool = getPool();
        await pool.query({ sql: "SELECT 1 AS ok", timeout: Math.min(getQueryTimeoutMs(), 5000) });

        const [tableRows] = await pool.query({
            sql: "SELECT TABLE_NAME AS tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()",
            timeout: Math.min(getQueryTimeoutMs(), 5000)
        });
        const existing = new Set((tableRows || []).map((r) => String(r.tableName || r.TABLE_NAME || "").toLowerCase()));
        const missingTables = REQUIRED_TABLES.filter((t) => !existing.has(t.toLowerCase()));

        return {
            connected: true,
            schemaReady: missingTables.length === 0,
            host: info.host,
            port: info.port,
            database: info.database,
            tlsEnabled: info.tlsEnabled,
            latencyMs: Date.now() - start,
            ...(missingTables.length > 0 ? { missingTables } : {})
        };
    } catch (err) {
        const classified = classifyMysqlError(err, "mysql");
        return {
            connected: false,
            schemaReady: false,
            host: info.host,
            port: info.port,
            database: info.database,
            tlsEnabled: info.tlsEnabled,
            error: classified.message,
            code: classified.code
        };
    }
}

module.exports = {
    REQUIRED_TABLES,
    getRawMysqlUrl,
    hasMysqlConfig,
    getQueryTimeoutMs,
    parseMysqlConnectionOptions,
    getMysqlSafeInfo,
    getPool,
    closePool,
    classifyMysqlError,
    query,
    withTransaction,
    parseJsonColumn,
    checkMysqlHealth
};
