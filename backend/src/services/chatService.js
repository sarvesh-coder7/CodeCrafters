const crypto = require("crypto");
const db = require("../config/database");
const { getUserOrAdminClient, classifySupabaseError } = require("../config/supabase");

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

async function listConversations({ accessToken = null, userId }) {
    if (!userId) return [];
    const mode = db.requirePersistentDatabase();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data, error } = await client
            .from("chat_conversations")
            .select("id, title, created_at, updated_at")
            .eq("user_id", String(userId))
            .order("updated_at", { ascending: false });

        if (error) {
            throw classifySupabaseError(error, "chat_conversations");
        }
        return (data || []).map(mapConversationRow);
    }

    const rows = db.prepare(`
        SELECT id, title, created_at, updated_at
        FROM chat_conversations
        WHERE user_id = ?
        ORDER BY updated_at DESC
    `).all(String(userId));
    return rows.map(mapConversationRow);
}

async function createConversation({ accessToken = null, userId, title = "New Chat" }) {
    const mode = db.requirePersistentDatabase();
    const id = crypto.randomUUID();
    const cleanTitle = String(title || "New Chat").trim().slice(0, 120) || "New Chat";

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data, error } = await client
            .from("chat_conversations")
            .insert({
                id,
                user_id: String(userId),
                title: cleanTitle
            })
            .select("id, title, created_at, updated_at")
            .single();

        if (error) {
            throw classifySupabaseError(error, "chat_conversations");
        }
        return mapConversationRow(data);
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

async function getConversationWithMessages({ accessToken = null, userId, conversationId }) {
    if (!userId || !conversationId) return null;
    const mode = db.requirePersistentDatabase();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data: conv, error: convErr } = await client
            .from("chat_conversations")
            .select("id, title, created_at, updated_at")
            .eq("id", String(conversationId))
            .eq("user_id", String(userId))
            .maybeSingle();

        if (convErr) {
            throw classifySupabaseError(convErr, "chat_conversations");
        }
        if (!conv) return null;

        const { data: msgs, error: msgErr } = await client
            .from("chat_messages")
            .select("id, conversation_id, role, content, attachment_names, analysis_id, created_at")
            .eq("conversation_id", String(conversationId))
            .eq("user_id", String(userId))
            .order("created_at", { ascending: true });

        if (msgErr) {
            throw classifySupabaseError(msgErr, "chat_messages");
        }

        return {
            conversation: mapConversationRow(conv),
            messages: (msgs || []).map(mapMessageRow)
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

async function renameConversation({ accessToken = null, userId, conversationId, title }) {
    const mode = db.requirePersistentDatabase();
    const cleanTitle = String(title || "").trim().slice(0, 120);
    if (!cleanTitle) {
        const err = new Error("Conversation title cannot be empty.");
        err.statusCode = 400;
        throw err;
    }

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data, error } = await client
            .from("chat_conversations")
            .update({
                title: cleanTitle,
                updated_at: new Date().toISOString()
            })
            .eq("id", String(conversationId))
            .eq("user_id", String(userId))
            .select("id, title, created_at, updated_at")
            .maybeSingle();

        if (error) {
            throw classifySupabaseError(error, "chat_conversations");
        }
        return mapConversationRow(data || null);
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

async function deleteConversation({ accessToken = null, userId, conversationId }) {
    const mode = db.requirePersistentDatabase();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data, error } = await client
            .from("chat_conversations")
            .delete()
            .eq("id", String(conversationId))
            .eq("user_id", String(userId))
            .select("id");

        if (error) {
            throw classifySupabaseError(error, "chat_conversations");
        }
        return Array.isArray(data) && data.length > 0;
    }

    const res = db.prepare(`
        DELETE FROM chat_conversations
        WHERE id = ? AND user_id = ?
    `).run(String(conversationId), String(userId));
    return Number(res?.changes || 0) > 0;
}

async function saveChatExchange({
    accessToken = null,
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
    const normalizedAttachments = Array.isArray(attachmentNames) ? attachmentNames : [];
    const serializedAttachments = JSON.stringify(normalizedAttachments);
    const resolvedAnalysisId = analysisId || (assistantPayload && assistantPayload.analysisId ? String(assistantPayload.analysisId) : null);

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const title = generateConversationTitle(titleSeed || userMessageText, normalizedAttachments);
        const { data, error } = await client.rpc("save_chat_exchange_tx", {
            p_user_id: String(userId),
            p_conversation_id: conversationId ? String(conversationId) : null,
            p_title: title,
            p_attachment_names: normalizedAttachments,
            p_analysis_id: resolvedAnalysisId,
            p_user_message_content: userDisplayContent,
            p_assistant_content: serializedAssistant
        });

        if (error) {
            throw classifySupabaseError(error, "chat_conversations");
        }

        const row = Array.isArray(data) ? data[0] : data;
        return {
            conversation: {
                id: row.conversation_id,
                title: row.conversation_title,
                created_at: toIsoString(row.conversation_created_at),
                updated_at: toIsoString(row.conversation_updated_at)
            },
            messages: [
                {
                    id: row.user_msg_id,
                    conversation_id: row.conversation_id,
                    role: "user",
                    content: userDisplayContent,
                    attachment_names: normalizedAttachments,
                    analysis_id: null,
                    created_at: toIsoString(row.user_msg_created_at)
                },
                {
                    id: row.assistant_msg_id,
                    conversation_id: row.conversation_id,
                    role: "assistant",
                    content: serializedAssistant,
                    attachment_names: normalizedAttachments,
                    analysis_id: resolvedAnalysisId,
                    created_at: toIsoString(row.assistant_msg_created_at)
                }
            ]
        };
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

async function syncEditedBriefToConversation({ accessToken = null, userId, conversationId, analysisId, updatedAnalysis }) {
    if (!conversationId || !analysisId || !updatedAnalysis) return false;

    const mode = db.getDatabaseMode();
    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        let query = client
            .from("chat_messages")
            .select("id, role, content, analysis_id")
            .eq("conversation_id", String(conversationId))
            .eq("role", "assistant")
            .order("created_at", { ascending: false });

        if (userId) {
            query = query.eq("user_id", String(userId));
        }

        const { data: messages, error } = await query;
        if (error) {
            throw classifySupabaseError(error, "chat_messages");
        }

        for (const msg of messages || []) {
            try {
                const parsed = JSON.parse(msg.content);
                if (parsed && String(parsed.analysisId || msg.analysis_id) === String(analysisId)) {
                    const nextContent = JSON.stringify({
                        ...parsed,
                        ...updatedAnalysis,
                        analysisId: parsed.analysisId,
                        providerUsed: parsed.providerUsed
                    });
                    let updateQuery = client
                        .from("chat_messages")
                        .update({ content: nextContent })
                        .eq("id", msg.id);
                    if (userId) {
                        updateQuery = updateQuery.eq("user_id", String(userId));
                    }
                    const { error: updErr } = await updateQuery;
                    if (updErr) {
                        throw classifySupabaseError(updErr, "chat_messages");
                    }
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
