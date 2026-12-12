const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const env = require("./env");
const supabaseConfig = require("./supabase");

let sqliteInstance = null;
let sqliteDbPath = null;

function isProductionRuntime() {
    return env.nodeEnv === "production" || Boolean(process.env.VERCEL);
}

function hasSupabaseConfig() {
    return supabaseConfig.hasSupabaseConfig();
}

function getDatabaseMode() {
    const requested = String(process.env.DB_ADAPTER || "").trim().toLowerCase();

    if (requested === "mysql") {
        const err = new Error("MySQL is no longer supported. Configure Supabase PostgreSQL environment variables.");
        err.statusCode = 503;
        err.code = "UNSUPPORTED_DB_ADAPTER";
        throw err;
    }

    if (isProductionRuntime()) {
        if (requested === "sqlite") {
            const err = new Error("SQLite temporary storage cannot be used in production. Configure SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY for persistent Supabase storage.");
            err.statusCode = 503;
            err.code = "SQLITE_DISALLOWED_IN_PRODUCTION";
            throw err;
        }
        return hasSupabaseConfig() ? "supabase" : "unconfigured";
    }

    if (env.nodeEnv === "test") {
        if (requested === "supabase") {
            return hasSupabaseConfig() ? "supabase" : "unconfigured";
        }
        return "sqlite";
    }

    if (requested === "sqlite") {
        const err = new Error("SQLite temporary storage is restricted to automated test runs. Configure SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY for Supabase storage.");
        err.statusCode = 503;
        err.code = "SQLITE_DISALLOWED_IN_PRODUCTION";
        throw err;
    }

    return hasSupabaseConfig() ? "supabase" : "unconfigured";
}

function createUnconfiguredDbError() {
    const err = new Error("Persistent Supabase database configuration is missing. Set SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, and SUPABASE_SECRET_KEY in backend environment variables.");
    err.statusCode = 503;
    err.code = "PERSISTENT_DB_UNCONFIGURED";
    return err;
}

function requirePersistentDatabase() {
    const mode = getDatabaseMode();
    if (mode === "unconfigured") {
        throw createUnconfiguredDbError();
    }
    return mode;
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

function initSqliteSchema(db) {
    db.exec("PRAGMA foreign_keys = ON;");
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec(`
        CREATE TABLE IF NOT EXISTS profiles (
            id TEXT PRIMARY KEY,
            email TEXT NOT NULL DEFAULT '',
            full_name TEXT NOT NULL DEFAULT '',
            phone TEXT NOT NULL DEFAULT '',
            dob TEXT NOT NULL DEFAULT '',
            gender TEXT NOT NULL DEFAULT '',
            college TEXT NOT NULL DEFAULT '',
            department TEXT NOT NULL DEFAULT '',
            year_of_study TEXT NOT NULL DEFAULT '',
            address TEXT DEFAULT '',
            photo TEXT DEFAULT '',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS chat_conversations (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL DEFAULT 'New Chat',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_chat_conv_user ON chat_conversations(user_id, updated_at);

        CREATE TABLE IF NOT EXISTS chat_messages (
            id TEXT PRIMARY KEY,
            conversation_id TEXT NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
            user_id TEXT NOT NULL,
            role TEXT NOT NULL,
            content TEXT NOT NULL,
            attachment_names TEXT DEFAULT '[]',
            analysis_id TEXT DEFAULT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_chat_messages_conv ON chat_messages(conversation_id, created_at);

        CREATE TABLE IF NOT EXISTS analyses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            conversation_id TEXT DEFAULT '',
            project_title TEXT NOT NULL,
            conversation_preview TEXT DEFAULT '',
            attachment_names TEXT DEFAULT '[]',
            result_json TEXT NOT NULL,
            provider_used TEXT DEFAULT '',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_analyses_user_id ON analyses(user_id);

        CREATE TABLE IF NOT EXISTS checklist_items (
            id TEXT NOT NULL,
            analysis_id TEXT NOT NULL,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            category TEXT NOT NULL DEFAULT 'deliverable',
            priority TEXT NOT NULL DEFAULT 'medium',
            status TEXT NOT NULL DEFAULT 'pending',
            source_requirement_id TEXT DEFAULT NULL,
            reason TEXT NOT NULL DEFAULT '',
            is_manual INTEGER NOT NULL DEFAULT 0,
            is_new INTEGER NOT NULL DEFAULT 0,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (analysis_id, id)
        );
        CREATE INDEX IF NOT EXISTS idx_checklist_user ON checklist_items(user_id);

        CREATE TABLE IF NOT EXISTS otp_challenges (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            email TEXT NOT NULL,
            purpose TEXT NOT NULL,
            otp_salt TEXT NOT NULL,
            otp_hash TEXT NOT NULL,
            attempts INTEGER NOT NULL DEFAULT 0,
            max_attempts INTEGER NOT NULL DEFAULT 5,
            expires_at INTEGER NOT NULL,
            last_sent_at INTEGER NOT NULL,
            sealed_session TEXT DEFAULT '',
            invalidated INTEGER NOT NULL DEFAULT 0,
            consumed_at INTEGER DEFAULT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_otp_email_purpose ON otp_challenges(email, purpose);

        CREATE TABLE IF NOT EXISTS analysis_idempotency (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            request_fingerprint TEXT NOT NULL,
            status TEXT NOT NULL,
            response_json TEXT DEFAULT NULL,
            expires_at INTEGER NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL,
            UNIQUE(user_id, idempotency_key)
        );
    `);

    const cols = db.prepare("PRAGMA table_info(analyses)").all();
    if (Array.isArray(cols) && !cols.some((c) => c.name === "conversation_id")) {
        db.exec("ALTER TABLE analyses ADD COLUMN conversation_id TEXT DEFAULT '';");
    }
}

function getSqliteDb() {
    if (isProductionRuntime() || env.nodeEnv !== "test") {
        const err = new Error("SQLite temporary storage is disabled outside automated test mode.");
        err.statusCode = 503;
        err.code = "SQLITE_DISALLOWED_IN_PRODUCTION";
        throw err;
    }

    const resolvedPath = (() => {
        const raw = process.env.DATABASE_URL || env.databaseUrl;
        return path.isAbsolute(raw) ? raw : path.resolve(__dirname, "../../", raw);
    })();

    if (sqliteInstance && sqliteDbPath === resolvedPath) {
        return sqliteInstance;
    }

    const dbDir = path.dirname(resolvedPath);
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
    }

    sqliteInstance = new DatabaseSync(resolvedPath);
    sqliteDbPath = resolvedPath;
    initSqliteSchema(sqliteInstance);
    return sqliteInstance;
}

if (getDatabaseMode() === "sqlite") {
    getSqliteDb();
}

module.exports = {
    isProductionRuntime,
    hasSupabaseConfig,
    getDatabaseMode,
    requirePersistentDatabase,
    createUnconfiguredDbError,
    classifySupabaseError: supabaseConfig.classifySupabaseError,
    checkSupabaseHealth: supabaseConfig.checkSupabaseHealth,
    parseJsonColumn,
    getSqliteDb,
    prepare(sql) {
        return getSqliteDb().prepare(sql);
    },
    exec(sql) {
        return getSqliteDb().exec(sql);
    },
    close() {
        if (sqliteInstance) {
            sqliteInstance.close();
            sqliteInstance = null;
            sqliteDbPath = null;
        }
    }
};
