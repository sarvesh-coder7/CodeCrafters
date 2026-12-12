const crypto = require("crypto");
const db = require("../config/database");

function generateConversationTitle(text, attachmentNames = []) {
    const clean = String(text || "").replace(/\s+/g, " ").trim();
    if (clean) {
        const words = clean.split(" ").slice(0, 7).join(" ");
        return words.length > 55 ? `${words.slice(0, 52).trim()}...` : words;
    }
    if (Array.isArray(attachmentNames) && attachmentNames.length > 0) {
        const label = `Files: ${attachmentNames.join(", ")}`;
        return label.length > 55 ? `${label.slice(0, 52).trim()}...` : label;
    }
    return "New Chat";
}

function toIsoString(val) {
    if (!val) return null;
    if (val instanceof Date) return val.toISOString();
    return String(val);
}

function mapConversationRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        title: row.title,
        created_at: toIsoString(row.created_at),
        updated_at: toIsoString(row.updated_at)
    };
}

function mapMessageRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        conversation_id: row.conversation_id,
        role: row.role,
        content: row.content,
        attachment_names: db.parseJsonColumn(row.attachment_names, []),
        analysis_id: row.analysis_id || null,
        created_at: toIsoString(row.created_at)
    };
}

async function listConversations({ userId }) {
    if (!userId) return [];
    const mode = db.requirePersistentDatabase();

    if (mode === "mysql") {
        const rows = await db.query(
            `SELECT id, title, created_at, updated_at
             FROM chat_conversations
             WHERE user_id = ?
             ORDER BY updated_at DESC`,
            [String(userId)],
            { resourceName: "chat_conversations" }
        );
        return rows.map(mapConversationRow);
    }

    const rows = db.prepare(`
        SELECT id, title, created_at, updated_at
        FROM chat_conversations
        WHERE user_id = ?
        ORDER BY updated_at DESC
    `).all(String(userId));
    return rows.map(mapConversationRow);
}

async function createConversation({ userId, title = "New Chat" }) {
    const mode = db.requirePersistentDatabase();
    const id = crypto.randomUUID();
    const cleanTitle = String(title || "New Chat").trim().slice(0, 120) || "New Chat";

    if (mode === "mysql") {
        await db.query(
            `INSERT INTO chat_conversations (id, user_id, title)
             VALUES (?, ?, ?)`,
            [id, String(userId), cleanTitle],
            { resourceName: "chat_conversations" }
        );
        const rows = await db.query(
            `SELECT id, title, created_at, updated_at
             FROM chat_conversations
             WHERE id = ? AND user_id = ?
             LIMIT 1`,
            [id, String(userId)],
            { resourceName: "chat_conversations" }
        );
        return mapConversationRow(rows[0]);
    }

    const now = new Date().toISOString();
    db.prepare(`
        INSERT INTO chat_conversations (id, user_id, title, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?)
    `).run(id, String(userId), cleanTitle, now, now);

    return {
        id,
        title: cleanTitle,
        created_at: now,
        updated_at: now
    };
}

async function getConversationWithMessages({ userId, conversationId }) {
    if (!userId || !conversationId) return null;
    const mode = db.requirePersistentDatabase();

    if (mode === "mysql") {
        const convRows = await db.query(
            `SELECT id, title, created_at, updated_at
             FROM chat_conversations
             WHERE id = ? AND user_id = ?
             LIMIT 1`,
            [String(conversationId), String(userId)],
            { resourceName: "chat_conversations" }
        );
        if (!convRows.length) return null;

        const msgRows = await db.query(
            `SELECT id, conversation_id, role, content, attachment_names, analysis_id, created_at
             FROM chat_messages
             WHERE conversation_id = ? AND user_id = ?
             ORDER BY created_at ASC`,
            [String(conversationId), String(userId)],
            { resourceName: "chat_messages" }
        );

        return {
            conversation: mapConversationRow(convRows[0]),
            messages: msgRows.map(mapMessageRow)
        };
    }

    const conv = db.prepare(`
        SELECT id, title, created_at, updated_at
        FROM chat_conversations
        WHERE id = ? AND user_id = ?
        LIMIT 1
    `).get(String(conversationId), String(userId));
    if (!conv) return null;

    const msgs = db.prepare(`
        SELECT id, conversation_id, role, content, attachment_names, analysis_id, created_at
        FROM chat_messages
        WHERE conversation_id = ? AND user_id = ?
        ORDER BY created_at ASC
    `).all(String(conversationId), String(userId));

    return {
        conversation: mapConversationRow(conv),
        messages: msgs.map(mapMessageRow)
    };
}

async function renameConversation({ userId, conversationId, title }) {
    const mode = db.requirePersistentDatabase();
    const cleanTitle = String(title || "").trim().slice(0, 120);
    if (!cleanTitle) {
        const err = new Error("Conversation title cannot be empty.");
        err.statusCode = 400;
        throw err;
    }

    if (mode === "mysql") {
        const res = await db.query(
            `UPDATE chat_conversations
             SET title = ?, updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ? AND user_id = ?`,
            [cleanTitle, String(conversationId), String(userId)],
            { resourceName: "chat_conversations" }
        );
        if (Number(res?.affectedRows || 0) === 0) return null;
        const rows = await db.query(
            `SELECT id, title, created_at, updated_at
             FROM chat_conversations
             WHERE id = ? AND user_id = ?
             LIMIT 1`,
            [String(conversationId), String(userId)],
            { resourceName: "chat_conversations" }
        );
        return mapConversationRow(rows[0] || null);
    }

    const now = new Date().toISOString();
    const res = db.prepare(`
        UPDATE chat_conversations
        SET title = ?, updated_at = ?
        WHERE id = ? AND user_id = ?
    `).run(cleanTitle, now, String(conversationId), String(userId));
    if (Number(res?.changes || 0) === 0) return null;

    const row = db.prepare(`
        SELECT id, title, created_at, updated_at
        FROM chat_conversations
        WHERE id = ? AND user_id = ?
        LIMIT 1
    `).get(String(conversationId), String(userId));
    return mapConversationRow(row || null);
}

async function deleteConversation({ userId, conversationId }) {
    const mode = db.requirePersistentDatabase();

    if (mode === "mysql") {
        const res = await db.query(
            `DELETE FROM chat_conversations
             WHERE id = ? AND user_id = ?`,
            [String(conversationId), String(userId)],
            { resourceName: "chat_conversations" }
        );
        return Number(res?.affectedRows || 0) > 0;
    }

    const res = db.prepare(`
        DELETE FROM chat_conversations
        WHERE id = ? AND user_id = ?
    `).run(String(conversationId), String(userId));
    return Number(res?.changes || 0) > 0;
}

async function saveChatExchange({
    userId,
    conversationId = null,
    titleSeed = "",
    attachmentNames = [],
    analysisId = null,
    userMessageText,
    assistantPayload
}) {
    const mode = db.requirePersistentDatabase();
    const userDisplayContent = userMessageText || (attachmentNames.length ? `Uploaded files: ${attachmentNames.join(", ")}` : "Project requirements");
    const serializedAssistant = typeof assistantPayload === "string"
        ? assistantPayload
        : JSON.stringify(assistantPayload);
    const serializedAttachments = JSON.stringify(Array.isArray(attachmentNames) ? attachmentNames : []);
    const resolvedAnalysisId = analysisId || (assistantPayload && assistantPayload.analysisId ? String(assistantPayload.analysisId) : null);

    if (mode === "mysql") {
        return db.withTransaction(async (tx) => {
            let activeConversationId = conversationId ? String(conversationId) : null;

            if (activeConversationId) {
                const convRows = await tx.query(
                    `SELECT id, title, created_at, updated_at
                     FROM chat_conversations
                     WHERE id = ? AND user_id = ?
                     LIMIT 1
                     FOR UPDATE`,
                    [activeConversationId, String(userId)]
                );
                if (!convRows.length) {
                    const err = new Error("Conversation not found or access denied.");
                    err.statusCode = 404;
                    throw err;
                }
            } else {
                activeConversationId = crypto.randomUUID();
                const title = generateConversationTitle(titleSeed || userMessageText, attachmentNames);
                await tx.query(
                    `INSERT INTO chat_conversations (id, user_id, title)
                     VALUES (?, ?, ?)`,
                    [activeConversationId, String(userId), title]
                );
            }

            const userMsgId = crypto.randomUUID();
            const assistantMsgId = crypto.randomUUID();
            const userTime = new Date();
            const assistantTime = new Date(userTime.getTime() + 1);

            await tx.query(
                `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, attachment_names, analysis_id, created_at)
                 VALUES (?, ?, ?, 'user', ?, ?, NULL, ?), (?, ?, ?, 'assistant', ?, ?, ?, ?)`,
                [
                    userMsgId, activeConversationId, String(userId), userDisplayContent, serializedAttachments, userTime,
                    assistantMsgId, activeConversationId, String(userId), serializedAssistant, serializedAttachments, resolvedAnalysisId, assistantTime
                ]
            );

            await tx.query(
                `UPDATE chat_conversations
                 SET updated_at = ?
                 WHERE id = ? AND user_id = ?`,
                [assistantTime, activeConversationId, String(userId)]
            );

            const [convRows, msgRows] = await Promise.all([
                tx.query(
                    `SELECT id, title, created_at, updated_at
                     FROM chat_conversations
                     WHERE id = ? AND user_id = ?
                     LIMIT 1`,
                    [activeConversationId, String(userId)]
                ),
                tx.query(
                    `SELECT id, conversation_id, role, content, attachment_names, analysis_id, created_at
                     FROM chat_messages
                     WHERE id IN (?, ?)
                     ORDER BY created_at ASC`,
                    [userMsgId, assistantMsgId]
                )
            ]);

            return {
                conversation: mapConversationRow(convRows[0]),
                messages: msgRows.map(mapMessageRow)
            };
        }, { resourceName: "chat_conversations" });
    }

    // SQLite test-only transaction
    db.exec("BEGIN IMMEDIATE");
    try {
        let activeConv = null;
        if (conversationId) {
            activeConv = db.prepare(`
                SELECT id, title, created_at, updated_at
                FROM chat_conversations
                WHERE id = ? AND user_id = ?
                LIMIT 1
            `).get(String(conversationId), String(userId));
            if (!activeConv) {
                const err = new Error("Conversation not found or access denied.");
                err.statusCode = 404;
                throw err;
            }
        } else {
            const newId = crypto.randomUUID();
            const title = generateConversationTitle(titleSeed || userMessageText, attachmentNames);
            const nowIso = new Date().toISOString();
            db.prepare(`
                INSERT INTO chat_conversations (id, user_id, title, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?)
            `).run(newId, String(userId), title, nowIso, nowIso);
            activeConv = { id: newId, title, created_at: nowIso, updated_at: nowIso };
        }

        const userMsgId = crypto.randomUUID();
        const assistantMsgId = crypto.randomUUID();
        const userTime = new Date().toISOString();
        const assistantTime = new Date(Date.now() + 1).toISOString();

        db.prepare(`
            INSERT INTO chat_messages (id, conversation_id, user_id, role, content, attachment_names, analysis_id, created_at)
            VALUES (?, ?, ?, 'user', ?, ?, NULL, ?)
        `).run(userMsgId, activeConv.id, String(userId), userDisplayContent, serializedAttachments, userTime);

        db.prepare(`
            INSERT INTO chat_messages (id, conversation_id, user_id, role, content, attachment_names, analysis_id, created_at)
            VALUES (?, ?, ?, 'assistant', ?, ?, ?, ?)
        `).run(assistantMsgId, activeConv.id, String(userId), serializedAssistant, serializedAttachments, resolvedAnalysisId, assistantTime);

        db.prepare(`
            UPDATE chat_conversations SET updated_at = ? WHERE id = ? AND user_id = ?
        `).run(assistantTime, activeConv.id, String(userId));

        db.exec("COMMIT");

        return {
            conversation: { ...activeConv, updated_at: assistantTime },
            messages: [
                {
                    id: userMsgId,
                    conversation_id: activeConv.id,
                    role: "user",
                    content: userDisplayContent,
                    attachment_names: attachmentNames,
                    analysis_id: null,
                    created_at: userTime
                },
                {
                    id: assistantMsgId,
                    conversation_id: activeConv.id,
                    role: "assistant",
                    content: serializedAssistant,
                    attachment_names: attachmentNames,
                    analysis_id: resolvedAnalysisId,
                    created_at: assistantTime
                }
            ]
        };
    } catch (err) {
        try { db.exec("ROLLBACK"); } catch (_e) {}
        throw err;
    }
}

async function syncEditedBriefToConversation({ userId, conversationId, analysisId, updatedAnalysis, tx = null }) {
    if (!conversationId || !analysisId || !updatedAnalysis) return false;

    const runQuery = tx
        ? (sql, params) => tx.query(sql, params)
        : (sql, params) => db.query(sql, params, { resourceName: "chat_messages" });

    const mode = db.getDatabaseMode();
    if (mode === "mysql") {
        const params = userId
            ? [String(conversationId), String(userId)]
            : [String(conversationId)];
        const messages = await runQuery(
            `SELECT id, role, content, analysis_id
             FROM chat_messages
             WHERE conversation_id = ? ${userId ? "AND user_id = ?" : ""} AND role = 'assistant'
             ORDER BY created_at DESC`,
            params
        );

        for (const msg of messages) {
            try {
                const parsed = JSON.parse(msg.content);
                if (parsed && String(parsed.analysisId || msg.analysis_id) === String(analysisId)) {
                    const nextContent = JSON.stringify({
                        ...parsed,
                        ...updatedAnalysis,
                        analysisId: parsed.analysisId,
                        providerUsed: parsed.providerUsed
                    });
                    await runQuery(
                        `UPDATE chat_messages SET content = ? WHERE id = ? ${userId ? "AND user_id = ?" : ""}`,
                        userId ? [nextContent, msg.id, String(userId)] : [nextContent, msg.id]
                    );
                    return true;
                }
            } catch (_err) {
                // Ignore non-JSON turns
            }
        }
        return false;
    }

    if (mode === "sqlite") {
        const messages = db.prepare(`
            SELECT id, role, content, analysis_id
            FROM chat_messages
            WHERE conversation_id = ? ${userId ? "AND user_id = ?" : ""} AND role = 'assistant'
            ORDER BY created_at DESC
        `).all(...(userId ? [String(conversationId), String(userId)] : [String(conversationId)]));

        for (const msg of messages) {
            try {
                const parsed = JSON.parse(msg.content);
                if (parsed && String(parsed.analysisId || msg.analysis_id) === String(analysisId)) {
                    const nextContent = JSON.stringify({
                        ...parsed,
                        ...updatedAnalysis,
                        analysisId: parsed.analysisId,
                        providerUsed: parsed.providerUsed
                    });
                    db.prepare(`
                        UPDATE chat_messages SET content = ? WHERE id = ?
                    `).run(nextContent, msg.id);
                    return true;
                }
            } catch (_err) {}
        }
    }

    return false;
}

module.exports = {
    generateConversationTitle,
    listConversations,
    createConversation,
    getConversationWithMessages,
    renameConversation,
    deleteConversation,
    saveChatExchange,
    syncEditedBriefToConversation
};
