const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const mysqlConfig = require("../config/mysql");

const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, "../../migrations");

const MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS schema_migrations (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    filename VARCHAR(255) NOT NULL,
    checksum CHAR(64) NOT NULL,
    applied_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    UNIQUE KEY uq_schema_migrations_filename (filename)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
`;

function splitSqlStatements(sqlText) {
    const cleanedLines = String(sqlText || "")
        .split(/\r?\n/)
        .map((line) => (line.trim().startsWith("--") ? "" : line))
        .join("\n");

    const statements = [];
    let current = "";
    let inSingle = false;
    let inDouble = false;
    let inBacktick = false;

    for (let i = 0; i < cleanedLines.length; i += 1) {
        const ch = cleanedLines[i];
        const prev = i > 0 ? cleanedLines[i - 1] : "";

        if (ch === "'" && !inDouble && !inBacktick && prev !== "\\") {
            inSingle = !inSingle;
        } else if (ch === "\"" && !inSingle && !inBacktick && prev !== "\\") {
            inDouble = !inDouble;
        } else if (ch === "`" && !inSingle && !inDouble) {
            inBacktick = !inBacktick;
        }

        if (ch === ";" && !inSingle && !inDouble && !inBacktick) {
            const stmt = current.trim();
            if (stmt) statements.push(stmt);
            current = "";
        } else {
            current += ch;
        }
    }

    const tail = current.trim();
    if (tail) statements.push(tail);
    return statements;
}

function listMigrationFiles(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
    if (!fs.existsSync(migrationsDir)) {
        return [];
    }
    return fs
        .readdirSync(migrationsDir)
        .filter((file) => /^\d+_.*\.sql$/i.test(file))
        .sort();
}

async function runMigrations({ migrationsDir = DEFAULT_MIGRATIONS_DIR } = {}) {
    if (!mysqlConfig.hasMysqlConfig()) {
        const err = new Error("MYSQL_URL is not configured. Cannot run MySQL migrations.");
        err.statusCode = 503;
        err.code = "MYSQL_UNCONFIGURED";
        throw err;
    }

    const files = listMigrationFiles(migrationsDir);
    const pool = mysqlConfig.getPool();
    const conn = await pool.getConnection();

    const appliedNow = [];
    const alreadyApplied = [];

    try {
        await conn.query({ sql: MIGRATIONS_TABLE_SQL, timeout: mysqlConfig.getQueryTimeoutMs() });

        const [existingRows] = await conn.query({
            sql: "SELECT filename, checksum FROM schema_migrations",
            timeout: mysqlConfig.getQueryTimeoutMs()
        });
        const appliedMap = new Map(existingRows.map((row) => [row.filename, row.checksum]));

        for (const filename of files) {
            const fullPath = path.join(migrationsDir, filename);
            const rawSql = fs.readFileSync(fullPath, "utf8");
            const checksum = crypto.createHash("sha256").update(rawSql).digest("hex");

            if (appliedMap.has(filename)) {
                const recordedChecksum = appliedMap.get(filename);
                if (recordedChecksum !== checksum) {
                    throw new Error(
                        `Migration checksum mismatch for ${filename}. Create a new migration file instead of modifying applied migrations.`
                    );
                }
                alreadyApplied.push(filename);
                continue;
            }

            const statements = splitSqlStatements(rawSql);
            for (const stmt of statements) {
                await conn.query({ sql: stmt, timeout: mysqlConfig.getQueryTimeoutMs() });
            }

            await conn.execute(
                "INSERT INTO schema_migrations (filename, checksum) VALUES (?, ?)",
                [filename, checksum]
            );
            appliedNow.push(filename);
        }

        return {
            applied: appliedNow,
            skipped: alreadyApplied,
            total: files.length
        };
    } catch (err) {
        throw mysqlConfig.classifyMysqlError(err, "schema_migrations");
    } finally {
        conn.release();
    }
}

module.exports = {
    DEFAULT_MIGRATIONS_DIR,
    splitSqlStatements,
    listMigrationFiles,
    runMigrations
};
