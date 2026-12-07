const fs = require("fs");
const os = require("os");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");
const env = require("./env");

let dbPath = path.isAbsolute(env.databaseUrl)
    ? env.databaseUrl
    : path.resolve(__dirname, "../../", env.databaseUrl);

if (process.env.VERCEL) {
    dbPath = path.join(os.tmpdir(), "briefready.db");
}

let dbDir = path.dirname(dbPath);
try {
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
    }
} catch (_err) {
    dbPath = path.join(os.tmpdir(), "briefready.db");
    dbDir = path.dirname(dbPath);
    if (!fs.existsSync(dbDir)) {
        fs.mkdirSync(dbDir, { recursive: true });
    }
}

const db = new DatabaseSync(dbPath);

// Enable foreign keys and WAL mode for better concurrency
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA journal_mode = WAL;");

function initDatabase() {
    db.exec(`
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            full_name TEXT NOT NULL,
            email TEXT NOT NULL UNIQUE,
            phone TEXT DEFAULT '',
            dob TEXT DEFAULT '',
            gender TEXT DEFAULT '',
            college TEXT DEFAULT '',
            department TEXT DEFAULT '',
            year TEXT DEFAULT '',
            address TEXT DEFAULT '',
            photo TEXT DEFAULT '',
            password_hash TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS analyses (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT NOT NULL,
            project_title TEXT NOT NULL,
            conversation_preview TEXT DEFAULT '',
            attachment_names TEXT DEFAULT '[]',
            result_json TEXT NOT NULL,
            provider_used TEXT DEFAULT '',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE INDEX IF NOT EXISTS idx_analyses_user_id ON analyses(user_id);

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
    `);

    // Migrate legacy analyses table if it still enforces a foreign key to local users(id)
    const tableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'analyses'").get();
    if (tableInfo && tableInfo.sql && tableInfo.sql.includes("FOREIGN KEY")) {
        db.exec(`
            PRAGMA foreign_keys = OFF;
            CREATE TABLE analyses_migrated (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id TEXT NOT NULL,
                project_title TEXT NOT NULL,
                conversation_preview TEXT DEFAULT '',
                attachment_names TEXT DEFAULT '[]',
                result_json TEXT NOT NULL,
                provider_used TEXT DEFAULT '',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            INSERT INTO analyses_migrated (id, user_id, project_title, conversation_preview, attachment_names, result_json, provider_used, created_at)
            SELECT id, CAST(user_id AS TEXT), project_title, conversation_preview, attachment_names, result_json, provider_used, created_at FROM analyses;
            DROP TABLE analyses;
            ALTER TABLE analyses_migrated RENAME TO analyses;
            CREATE INDEX IF NOT EXISTS idx_analyses_user_id ON analyses(user_id);
            PRAGMA foreign_keys = ON;
        `);
    }
}

initDatabase();

module.exports = db;
