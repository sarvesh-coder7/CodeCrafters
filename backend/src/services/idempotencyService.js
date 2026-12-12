const crypto = require("crypto");
const db = require("../config/database");

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const STALE_IN_PROGRESS_MS = 2 * 60 * 1000;

function computeRequestFingerprint({ userId, conversationId = null, conversation = "", fileHashes = [] }) {
    const sortedFiles = [...fileHashes].sort().join(",");
    return crypto
        .createHash("sha256")
        .update(`${userId}:${conversationId || "new"}:${conversation}:${sortedFiles}`)
        .digest("hex");
}

function normalizeIdempotencyKey(rawKey) {
    if (typeof rawKey !== "string") return "";
    const trimmed = rawKey.trim();
    if (!trimmed || trimmed.length > 128) return "";
    if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) return "";
    return trimmed;
}

async function beginRequest({ userId, idempotencyKey, requestFingerprint }) {
    if (!idempotencyKey) {
        return { action: "proceed" };
    }

    const mode = db.requirePersistentDatabase();
    const now = Date.now();

    if (mode === "mysql") {
        return db.withTransaction(async (tx) => {
            const rows = await tx.query(
                `SELECT *
                 FROM analysis_idempotency
                 WHERE user_id = ? AND idempotency_key = ?
                 LIMIT 1
                 FOR UPDATE`,
                [String(userId), idempotencyKey]
            );
            const existing = rows[0] || null;

            const isExpired = existing && Number(existing.expires_at) < now;
            const isStaleInProgress = existing && existing.status === "in_progress" && (now - Number(existing.updated_at) > STALE_IN_PROGRESS_MS);

            if (!existing || isExpired || isStaleInProgress) {
                if (existing) {
                    await tx.query(
                        `UPDATE analysis_idempotency
                         SET request_fingerprint = ?, status = 'in_progress', response_json = NULL, expires_at = ?, updated_at = ?
                         WHERE user_id = ? AND idempotency_key = ?`,
                        [requestFingerprint, now + IDEMPOTENCY_TTL_MS, now, String(userId), idempotencyKey]
                    );
                } else {
                    await tx.query(
                        `INSERT INTO analysis_idempotency (
                            id, user_id, idempotency_key, request_fingerprint, status, response_json, expires_at, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, 'in_progress', NULL, ?, ?, ?)`,
                        [crypto.randomUUID(), String(userId), idempotencyKey, requestFingerprint, now + IDEMPOTENCY_TTL_MS, now, now]
                    );
                }
                return { action: "proceed" };
            }

            if (existing.request_fingerprint !== requestFingerprint) {
                const err = new Error("This request key was already used with different input. Please refresh or edit your request.");
                err.statusCode = 422;
                err.code = "IDEMPOTENCY_CONFLICT";
                throw err;
            }

            if (existing.status === "completed" && existing.response_json) {
                const parsedResponse = db.parseJsonColumn(existing.response_json, null);
                if (parsedResponse) {
                    return { action: "replay", response: parsedResponse };
                }
            }

            return { action: "in_progress" };
        }, { resourceName: "analysis_idempotency" });
    }

    // SQLite test-only adapter
    db.exec("BEGIN IMMEDIATE");
    try {
        const existing = db.prepare(`
            SELECT * FROM analysis_idempotency
            WHERE user_id = ? AND idempotency_key = ?
        `).get(String(userId), idempotencyKey);

        if (!existing || existing.expires_at < now || (existing.status === "in_progress" && (now - existing.updated_at > STALE_IN_PROGRESS_MS))) {
            if (existing) {
                db.prepare(`
                    UPDATE analysis_idempotency
                    SET request_fingerprint = ?, status = 'in_progress', response_json = NULL, expires_at = ?, updated_at = ?
                    WHERE user_id = ? AND idempotency_key = ?
                `).run(requestFingerprint, now + IDEMPOTENCY_TTL_MS, now, String(userId), idempotencyKey);
            } else {
                db.prepare(`
                    INSERT INTO analysis_idempotency (
                        id, user_id, idempotency_key, request_fingerprint, status, response_json, expires_at, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, 'in_progress', NULL, ?, ?, ?)
                `).run(crypto.randomUUID(), String(userId), idempotencyKey, requestFingerprint, now + IDEMPOTENCY_TTL_MS, now, now);
            }
            db.exec("COMMIT");
            return { action: "proceed" };
        }

        db.exec("COMMIT");

        if (existing.request_fingerprint !== requestFingerprint) {
            const err = new Error("This request key was already used with different input. Please refresh or edit your request.");
            err.statusCode = 422;
            err.code = "IDEMPOTENCY_CONFLICT";
            throw err;
        }

        if (existing.status === "completed" && existing.response_json) {
            return { action: "replay", response: JSON.parse(existing.response_json) };
        }

        return { action: "in_progress" };
    } catch (err) {
        try { db.exec("ROLLBACK"); } catch (_e) {}
        throw err;
    }
}

async function completeRequest({ userId, idempotencyKey, responsePayload }) {
    if (!idempotencyKey) return;
    const mode = db.getDatabaseMode();
    const now = Date.now();

    if (mode === "mysql") {
        await db.query(
            `UPDATE analysis_idempotency
             SET status = 'completed', response_json = ?, updated_at = ?
             WHERE user_id = ? AND idempotency_key = ?`,
            [JSON.stringify(responsePayload), now, String(userId), idempotencyKey],
            { resourceName: "analysis_idempotency" }
        );
        return;
    }

    if (mode === "sqlite") {
        db.prepare(`
            UPDATE analysis_idempotency
            SET status = 'completed', response_json = ?, updated_at = ?
            WHERE user_id = ? AND idempotency_key = ?
        `).run(JSON.stringify(responsePayload), now, String(userId), idempotencyKey);
    }
}

async function abortRequest({ userId, idempotencyKey }) {
    if (!idempotencyKey) return;
    const mode = db.getDatabaseMode();

    if (mode === "mysql") {
        await db.query(
            `DELETE FROM analysis_idempotency
             WHERE user_id = ? AND idempotency_key = ? AND status = 'in_progress'`,
            [String(userId), idempotencyKey],
            { resourceName: "analysis_idempotency" }
        );
        return;
    }

    if (mode === "sqlite") {
        db.prepare(`
            DELETE FROM analysis_idempotency
            WHERE user_id = ? AND idempotency_key = ? AND status = 'in_progress'
        `).run(String(userId), idempotencyKey);
    }
}

module.exports = {
    computeRequestFingerprint,
    normalizeIdempotencyKey,
    beginRequest,
    completeRequest,
    abortRequest
};
