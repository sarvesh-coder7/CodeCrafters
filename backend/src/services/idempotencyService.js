const crypto = require("crypto");
const db = require("../config/database");
const { getUserOrAdminClient, classifySupabaseError } = require("../config/supabase");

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

async function beginRequest({ accessToken = null, userId, idempotencyKey, requestFingerprint }) {
    if (!idempotencyKey) {
        return { action: "proceed" };
    }

    const mode = db.requirePersistentDatabase();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data, error } = await client.rpc("begin_analysis_idempotency_tx", {
            p_user_id: String(userId),
            p_idempotency_key: idempotencyKey,
            p_request_fingerprint: requestFingerprint,
            p_ttl_ms: IDEMPOTENCY_TTL_MS,
            p_stale_ms: STALE_IN_PROGRESS_MS
        });

        if (error) {
            throw classifySupabaseError(error, "analysis_idempotency");
        }

        const row = Array.isArray(data) ? data[0] : data;
        if (!row) {
            return { action: "proceed" };
        }

        if (row.action === "conflict") {
            const err = new Error("This request key was already used with different input. Please refresh or edit your request.");
            err.statusCode = 422;
            err.code = "IDEMPOTENCY_CONFLICT";
            throw err;
        }

        if (row.action === "replay" && row.response_json) {
            const parsedResponse = db.parseJsonColumn(row.response_json, null);
            if (parsedResponse) {
                return { action: "replay", response: parsedResponse };
            }
        }

        if (row.action === "in_progress") {
            return { action: "in_progress" };
        }

        return { action: "proceed" };
    }

    // SQLite test-only adapter
    const now = Date.now();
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

async function completeRequest({ accessToken = null, userId, idempotencyKey, responsePayload }) {
    if (!idempotencyKey) return;
    const mode = db.getDatabaseMode();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { error } = await client
            .from("analysis_idempotency")
            .update({
                status: "completed",
                response_json: responsePayload,
                updated_at: new Date().toISOString()
            })
            .eq("user_id", String(userId))
            .eq("idempotency_key", idempotencyKey);

        if (error) {
            throw classifySupabaseError(error, "analysis_idempotency");
        }
        return;
    }

    if (mode === "sqlite") {
        const now = Date.now();
        db.prepare(`
            UPDATE analysis_idempotency
            SET status = 'completed', response_json = ?, updated_at = ?
            WHERE user_id = ? AND idempotency_key = ?
        `).run(JSON.stringify(responsePayload), now, String(userId), idempotencyKey);
    }
}

async function abortRequest({ accessToken = null, userId, idempotencyKey }) {
    if (!idempotencyKey) return;
    const mode = db.getDatabaseMode();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { error } = await client
            .from("analysis_idempotency")
            .delete()
            .eq("user_id", String(userId))
            .eq("idempotency_key", idempotencyKey)
            .eq("status", "in_progress");

        if (error) {
            throw classifySupabaseError(error, "analysis_idempotency");
        }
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
