const crypto = require("crypto");
const db = require("../config/database");
const { formatAnalysisBrief } = require("../utils/briefFormatter");
const {
    normalizeTitleKey,
    normalizeChecklistItem,
    calculateChecklistProgress
} = require("../utils/checklistUtils");
const { detectMaterialRequirementEdit } = require("../utils/sourceEvidence");
const { generateConversationTitle, syncEditedBriefToConversation } = require("./chatService");

function parseAttachmentNames(raw) {
    return db.parseJsonColumn(raw, []);
}

function parseResultJson(raw) {
    return db.parseJsonColumn(raw, {});
}

function toIsoString(val) {
    if (!val) return null;
    if (val instanceof Date) return val.toISOString();
    return String(val);
}

function mapChecklistDbRow(row) {
    return {
        id: row.id,
        title: row.title,
        description: row.description || "",
        category: row.category || "deliverable",
        priority: row.priority || "medium",
        status: row.status || "pending",
        sourceRequirementId: row.source_requirement_id || null,
        reason: row.reason || "",
        isManual: Boolean(row.is_manual),
        isNew: Boolean(row.is_new)
    };
}

function hydrateAnalysisWithChecklist(rawAnalysis, checklistRows = []) {
    const parsed = parseResultJson(rawAnalysis);
    const hasRelationalChecklist = Array.isArray(checklistRows) && checklistRows.length > 0;
    const checklist = hasRelationalChecklist
        ? checklistRows.map(mapChecklistDbRow)
        : (Array.isArray(parsed.checklist) ? parsed.checklist : []);

    return {
        ...parsed,
        checklist,
        checklistProgress: calculateChecklistProgress(checklist)
    };
}

async function syncChecklistRowsMysql(tx, analysisId, userId, checklist = []) {
    await tx.query(
        "DELETE FROM checklist_items WHERE analysis_id = ? AND user_id = ?",
        [String(analysisId), String(userId)]
    );

    if (!Array.isArray(checklist) || checklist.length === 0) return;

    const placeholders = [];
    const params = [];
    checklist.forEach((rawItem, idx) => {
        const item = normalizeChecklistItem(rawItem, idx);
        placeholders.push("(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
        params.push(
            String(item.id),
            String(analysisId),
            String(userId),
            String(item.title).slice(0, 255),
            String(item.description || ""),
            item.category,
            item.priority,
            item.status,
            item.sourceRequirementId ? String(item.sourceRequirementId).slice(0, 64) : null,
            String(item.reason || "").slice(0, 500),
            item.isManual ? 1 : 0,
            item.isNew ? 1 : 0,
            idx
        );
    });

    await tx.query(
        `INSERT INTO checklist_items (
            id, analysis_id, user_id, title, description, category, priority, status,
            source_requirement_id, reason, is_manual, is_new, sort_order
        ) VALUES ${placeholders.join(", ")}`,
        params
    );
}

function syncChecklistRowsSqlite(analysisId, userId, checklist = []) {
    db.prepare(
        "DELETE FROM checklist_items WHERE analysis_id = ? AND user_id = ?"
    ).run(String(analysisId), String(userId));

    if (!Array.isArray(checklist) || checklist.length === 0) return;

    const insertStmt = db.prepare(`
        INSERT INTO checklist_items (
            id, analysis_id, user_id, title, description, category, priority, status,
            source_requirement_id, reason, is_manual, is_new, sort_order
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    checklist.forEach((rawItem, idx) => {
        const item = normalizeChecklistItem(rawItem, idx);
        insertStmt.run(
            String(item.id),
            String(analysisId),
            String(userId),
            String(item.title).slice(0, 255),
            String(item.description || ""),
            item.category,
            item.priority,
            item.status,
            item.sourceRequirementId ? String(item.sourceRequirementId).slice(0, 64) : null,
            String(item.reason || "").slice(0, 500),
            item.isManual ? 1 : 0,
            item.isNew ? 1 : 0,
            idx
        );
    });
}

async function saveAnalysis({
    userId,
    conversationId = null,
    conversation = "",
    attachmentNames = [],
    analysis,
    providerUsed = ""
}) {
    const mode = db.requirePersistentDatabase();
    const preview = String(conversation || "").trim().slice(0, 200);
    const projectTitle = String(analysis?.projectTitle || "Untitled Project Brief").slice(0, 255);
    const checklist = Array.isArray(analysis?.checklist) ? analysis.checklist : [];

    if (mode === "mysql") {
        const analysisId = analysis?.analysisId ? String(analysis.analysisId) : crypto.randomUUID();
        const serializedAttachments = JSON.stringify(attachmentNames || []);
        const serializedSnapshot = analysis?.originalSnapshot ? JSON.stringify(analysis.originalSnapshot) : null;
        const serializedResult = JSON.stringify(analysis || {});

        await db.withTransaction(async (tx) => {
            await tx.query(
                `INSERT INTO brief_analyses (
                    id, user_id, conversation_id, project_title, conversation_preview,
                    attachment_names, original_snapshot, result_json, brief_edited, provider_used
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    analysisId,
                    String(userId),
                    conversationId ? String(conversationId) : null,
                    projectTitle,
                    preview,
                    serializedAttachments,
                    serializedSnapshot,
                    serializedResult,
                    analysis?.briefEdited ? 1 : 0,
                    providerUsed || ""
                ]
            );
            await syncChecklistRowsMysql(tx, analysisId, userId, checklist);
        }, { resourceName: "brief_analyses" });

        return analysisId;
    }

    const result = db.prepare(`
        INSERT INTO analyses (user_id, conversation_id, project_title, conversation_preview, attachment_names, result_json, provider_used)
        VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
        String(userId),
        conversationId ? String(conversationId) : "",
        projectTitle,
        preview,
        JSON.stringify(attachmentNames || []),
        JSON.stringify(analysis),
        providerUsed || ""
    );

    const insertedId = Number(result.lastInsertRowid);
    syncChecklistRowsSqlite(insertedId, userId, checklist);
    return insertedId;
}

async function saveAnalysisWithChatExchange({
    userId,
    conversationId = null,
    conversation = "",
    attachmentNames = [],
    analysis,
    providerUsed = "",
    primaryProvider = "",
    usedFallback = false,
    fallbackNotice = ""
}) {
    const mode = db.requirePersistentDatabase();
    const preview = String(conversation || "").trim().slice(0, 200);
    const projectTitle = String(analysis?.projectTitle || "Untitled Project Brief").slice(0, 255);
    const checklist = Array.isArray(analysis?.checklist) ? analysis.checklist : [];
    const serializedAttachments = JSON.stringify(Array.isArray(attachmentNames) ? attachmentNames : []);
    const serializedSnapshot = analysis?.originalSnapshot ? JSON.stringify(analysis.originalSnapshot) : null;
    const serializedResult = JSON.stringify(analysis || {});
    const userDisplayContent = conversation || (attachmentNames.length ? `Uploaded files: ${attachmentNames.join(", ")}` : "Project requirements");

    if (mode === "mysql") {
        return db.withTransaction(async (tx) => {
            let activeConvId = conversationId ? String(conversationId) : null;
            let activeConvTitle = null;

            if (activeConvId) {
                const convRows = await tx.query(
                    `SELECT id, title
                     FROM chat_conversations
                     WHERE id = ? AND user_id = ?
                     LIMIT 1
                     FOR UPDATE`,
                    [activeConvId, String(userId)]
                );
                if (!convRows.length) {
                    const err = new Error("Conversation not found or access denied.");
                    err.statusCode = 404;
                    throw err;
                }
                activeConvTitle = convRows[0].title;
            } else {
                activeConvId = crypto.randomUUID();
                activeConvTitle = generateConversationTitle(projectTitle || conversation, attachmentNames);
                await tx.query(
                    `INSERT INTO chat_conversations (id, user_id, title)
                     VALUES (?, ?, ?)`,
                    [activeConvId, String(userId), activeConvTitle]
                );
            }

            const analysisId = crypto.randomUUID();
            await tx.query(
                `INSERT INTO brief_analyses (
                    id, user_id, conversation_id, project_title, conversation_preview,
                    attachment_names, original_snapshot, result_json, brief_edited, provider_used
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    analysisId,
                    String(userId),
                    activeConvId,
                    projectTitle,
                    preview,
                    serializedAttachments,
                    serializedSnapshot,
                    serializedResult,
                    analysis?.briefEdited ? 1 : 0,
                    providerUsed || ""
                ]
            );

            await syncChecklistRowsMysql(tx, analysisId, userId, checklist);

            const assistantPayload = {
                analysisId,
                providerUsed,
                primaryProvider,
                usedFallback,
                ...(fallbackNotice ? { fallbackNotice } : {}),
                ...analysis
            };

            const userMsgId = crypto.randomUUID();
            const assistantMsgId = crypto.randomUUID();
            const userTime = new Date();
            const assistantTime = new Date(userTime.getTime() + 1);

            await tx.query(
                `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, attachment_names, analysis_id, created_at)
                 VALUES (?, ?, ?, 'user', ?, ?, NULL, ?), (?, ?, ?, 'assistant', ?, ?, ?, ?)`,
                [
                    userMsgId, activeConvId, String(userId), userDisplayContent, serializedAttachments, userTime,
                    assistantMsgId, activeConvId, String(userId), JSON.stringify(assistantPayload), serializedAttachments, analysisId, assistantTime
                ]
            );

            await tx.query(
                `UPDATE chat_conversations SET updated_at = ? WHERE id = ? AND user_id = ?`,
                [assistantTime, activeConvId, String(userId)]
            );

            return {
                analysisId,
                conversation: {
                    id: activeConvId,
                    title: activeConvTitle
                }
            };
        }, { resourceName: "brief_analyses" });
    }

    // SQLite test-only transaction
    db.exec("BEGIN IMMEDIATE");
    try {
        let activeConvId = conversationId ? String(conversationId) : null;
        let activeConvTitle = null;

        if (activeConvId) {
            const conv = db.prepare(`
                SELECT id, title FROM chat_conversations WHERE id = ? AND user_id = ? LIMIT 1
            `).get(activeConvId, String(userId));
            if (conv) {
                activeConvTitle = conv.title;
            }
        }

        const insertAnalysisRes = db.prepare(`
            INSERT INTO analyses (user_id, conversation_id, project_title, conversation_preview, attachment_names, result_json, provider_used)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
            String(userId),
            activeConvId || "",
            projectTitle,
            preview,
            serializedAttachments,
            serializedResult,
            providerUsed || ""
        );
        const analysisId = Number(insertAnalysisRes.lastInsertRowid);
        syncChecklistRowsSqlite(analysisId, userId, checklist);

        db.exec("COMMIT");
        return {
            analysisId,
            conversation: activeConvId ? { id: activeConvId, title: activeConvTitle } : null
        };
    } catch (err) {
        try { db.exec("ROLLBACK"); } catch (_e) {}
        throw err;
    }
}

async function linkAnalysisToConversation({ userId, analysisId, conversationId }) {
    if (!analysisId || !conversationId) return;
    const mode = db.getDatabaseMode();

    if (mode === "mysql") {
        await db.query(
            `UPDATE brief_analyses
             SET conversation_id = ?, updated_at = CURRENT_TIMESTAMP(3)
             WHERE id = ? AND user_id = ?`,
            [String(conversationId), String(analysisId), String(userId)],
            { resourceName: "brief_analyses" }
        );
        return;
    }

    if (mode === "sqlite") {
        db.prepare(`
            UPDATE analyses
            SET conversation_id = ?
            WHERE id = ? AND user_id = ?
        `).run(String(conversationId), analysisId, String(userId));
    }
}

async function getUserAnalyses({ userId } = {}) {
    const mode = db.requirePersistentDatabase();

    if (mode === "mysql") {
        const rows = await db.query(
            `SELECT id, conversation_id, project_title, conversation_preview, attachment_names, provider_used, created_at, updated_at
             FROM brief_analyses
             WHERE user_id = ?
             ORDER BY created_at DESC`,
            [String(userId)],
            { resourceName: "brief_analyses" }
        );
        return rows.map((row) => ({
            id: row.id,
            conversationId: row.conversation_id || null,
            projectTitle: row.project_title,
            conversationPreview: row.conversation_preview,
            attachmentNames: parseAttachmentNames(row.attachment_names),
            providerUsed: row.provider_used,
            createdAt: toIsoString(row.created_at),
            updatedAt: toIsoString(row.updated_at)
        }));
    }

    const rows = db.prepare(`
        SELECT id, conversation_id, project_title, conversation_preview, attachment_names, provider_used, created_at
        FROM analyses
        WHERE user_id = ?
        ORDER BY datetime(created_at) DESC, id DESC
    `).all(String(userId));

    return rows.map((row) => ({
        id: row.id,
        conversationId: row.conversation_id || null,
        projectTitle: row.project_title,
        conversationPreview: row.conversation_preview,
        attachmentNames: parseAttachmentNames(row.attachment_names),
        providerUsed: row.provider_used,
        createdAt: row.created_at
    }));
}

async function getUserAnalysisById({ userId, analysisId }) {
    const mode = db.requirePersistentDatabase();

    if (mode === "mysql") {
        const rows = await db.query(
            `SELECT id, user_id, conversation_id, project_title, conversation_preview,
                    attachment_names, original_snapshot, result_json, brief_edited, provider_used, created_at, updated_at
             FROM brief_analyses
             WHERE id = ? AND user_id = ?
             LIMIT 1`,
            [String(analysisId), String(userId)],
            { resourceName: "brief_analyses" }
        );
        const row = rows[0];
        if (!row) return null;

        const checklistRows = await db.query(
            `SELECT id, title, description, category, priority, status, source_requirement_id, reason, is_manual, is_new
             FROM checklist_items
             WHERE analysis_id = ? AND user_id = ?
             ORDER BY sort_order ASC`,
            [String(analysisId), String(userId)],
            { resourceName: "checklist_items" }
        );

        const parsedResult = parseResultJson(row.result_json);
        const hydrated = parsedResult?.checklistCustomized && checklistRows.length === 0
            ? { ...parsedResult, checklist: [], checklistProgress: calculateChecklistProgress([]) }
            : hydrateAnalysisWithChecklist(parsedResult, checklistRows);

        if (row.original_snapshot && !hydrated.originalSnapshot) {
            hydrated.originalSnapshot = db.parseJsonColumn(row.original_snapshot, null);
        }

        return {
            id: row.id,
            conversationId: row.conversation_id || null,
            projectTitle: row.project_title,
            conversationPreview: row.conversation_preview,
            attachmentNames: parseAttachmentNames(row.attachment_names),
            providerUsed: row.provider_used,
            createdAt: toIsoString(row.created_at),
            updatedAt: toIsoString(row.updated_at),
            analysis: hydrated
        };
    }

    const row = db.prepare(`
        SELECT id, user_id, conversation_id, project_title, conversation_preview, attachment_names, result_json, provider_used, created_at
        FROM analyses
        WHERE id = ? AND user_id = ?
    `).get(analysisId, String(userId));

    if (!row) return null;

    const checklistRows = db.prepare(`
        SELECT id, title, description, category, priority, status, source_requirement_id, reason, is_manual, is_new
        FROM checklist_items
        WHERE analysis_id = ? AND user_id = ?
        ORDER BY sort_order ASC
    `).all(String(analysisId), String(userId));

    const parsedResult = parseResultJson(row.result_json);
    const hydrated = parsedResult?.checklistCustomized && checklistRows.length === 0
        ? { ...parsedResult, checklist: [], checklistProgress: calculateChecklistProgress([]) }
        : hydrateAnalysisWithChecklist(parsedResult, checklistRows);

    return {
        id: row.id,
        conversationId: row.conversation_id || null,
        projectTitle: row.project_title,
        conversationPreview: row.conversation_preview,
        attachmentNames: parseAttachmentNames(row.attachment_names),
        providerUsed: row.provider_used,
        createdAt: row.created_at,
        analysis: hydrated
    };
}

async function getLatestAnalysisByConversation({ userId, conversationId }) {
    if (!conversationId) return null;
    const mode = db.getDatabaseMode();

    if (mode === "mysql") {
        const rows = await db.query(
            `SELECT id, user_id, conversation_id, project_title, conversation_preview,
                    attachment_names, original_snapshot, result_json, brief_edited, provider_used, created_at, updated_at
             FROM brief_analyses
             WHERE conversation_id = ? AND user_id = ?
             ORDER BY created_at DESC
             LIMIT 1`,
            [String(conversationId), String(userId)],
            { resourceName: "brief_analyses" }
        );
        const row = rows[0];
        if (!row) return null;

        const checklistRows = await db.query(
            `SELECT id, title, description, category, priority, status, source_requirement_id, reason, is_manual, is_new
             FROM checklist_items
             WHERE analysis_id = ? AND user_id = ?
             ORDER BY sort_order ASC`,
            [String(row.id), String(userId)],
            { resourceName: "checklist_items" }
        );

        return {
            id: row.id,
            conversationId: row.conversation_id || null,
            projectTitle: row.project_title,
            conversationPreview: row.conversation_preview,
            attachmentNames: parseAttachmentNames(row.attachment_names),
            providerUsed: row.provider_used,
            createdAt: toIsoString(row.created_at),
            updatedAt: toIsoString(row.updated_at),
            analysis: hydrateAnalysisWithChecklist(row.result_json, checklistRows)
        };
    }

    if (mode === "sqlite") {
        const row = db.prepare(`
            SELECT id, user_id, conversation_id, project_title, conversation_preview, attachment_names, result_json, provider_used, created_at
            FROM analyses
            WHERE conversation_id = ? AND user_id = ?
            ORDER BY datetime(created_at) DESC, id DESC
            LIMIT 1
        `).get(String(conversationId), String(userId));
        if (!row) return null;
        return {
            id: row.id,
            conversationId: row.conversation_id || null,
            projectTitle: row.project_title,
            conversationPreview: row.conversation_preview,
            attachmentNames: parseAttachmentNames(row.attachment_names),
            providerUsed: row.provider_used,
            createdAt: row.created_at,
            analysis: parseResultJson(row.result_json)
        };
    }

    return null;
}

async function persistUpdatedAnalysisResult({ userId, analysisId, existing, updatedAnalysis }) {
    const mode = db.requirePersistentDatabase();
    const checklist = Array.isArray(updatedAnalysis?.checklist) ? updatedAnalysis.checklist : [];

    if (mode === "mysql") {
        const updatedRow = await db.withTransaction(async (tx) => {
            const res = await tx.query(
                `UPDATE brief_analyses
                 SET project_title = ?,
                     original_snapshot = COALESCE(original_snapshot, ?),
                     result_json = ?,
                     brief_edited = ?,
                     updated_at = CURRENT_TIMESTAMP(3)
                 WHERE id = ? AND user_id = ?`,
                [
                    String(updatedAnalysis.projectTitle).slice(0, 255),
                    updatedAnalysis.originalSnapshot ? JSON.stringify(updatedAnalysis.originalSnapshot) : null,
                    JSON.stringify(updatedAnalysis),
                    updatedAnalysis.briefEdited ? 1 : 0,
                    String(analysisId),
                    String(userId)
                ]
            );
            if (Number(res?.affectedRows || 0) === 0) {
                return null;
            }

            await syncChecklistRowsMysql(tx, analysisId, userId, checklist);

            if (existing?.conversationId) {
                await syncEditedBriefToConversation({
                    userId,
                    conversationId: existing.conversationId,
                    analysisId,
                    updatedAnalysis,
                    tx
                });
            }

            const rows = await tx.query(
                `SELECT id, conversation_id, project_title, conversation_preview, attachment_names, provider_used, created_at, updated_at
                 FROM brief_analyses
                 WHERE id = ? AND user_id = ?
                 LIMIT 1`,
                [String(analysisId), String(userId)]
            );
            return rows[0] || null;
        }, { resourceName: "brief_analyses" });

        if (!updatedRow) return null;

        return {
            id: updatedRow.id,
            conversationId: updatedRow.conversation_id || null,
            projectTitle: updatedRow.project_title,
            conversationPreview: updatedRow.conversation_preview,
            attachmentNames: parseAttachmentNames(updatedRow.attachment_names),
            providerUsed: updatedRow.provider_used,
            createdAt: toIsoString(updatedRow.created_at),
            updatedAt: toIsoString(updatedRow.updated_at),
            analysis: updatedAnalysis
        };
    }

    db.exec("BEGIN IMMEDIATE");
    try {
        const res = db.prepare(`
            UPDATE analyses
            SET project_title = ?, result_json = ?
            WHERE id = ? AND user_id = ?
        `).run(updatedAnalysis.projectTitle, JSON.stringify(updatedAnalysis), analysisId, String(userId));

        if (res.changes === 0) {
            db.exec("ROLLBACK");
            return null;
        }

        syncChecklistRowsSqlite(analysisId, userId, checklist);
        db.exec("COMMIT");
    } catch (err) {
        try { db.exec("ROLLBACK"); } catch (_e) {}
        throw err;
    }

    return {
        ...existing,
        projectTitle: updatedAnalysis.projectTitle,
        analysis: updatedAnalysis
    };
}

function ensureOriginalSnapshot(currentAnalysis = {}, fallbackTitle = "") {
    if (currentAnalysis.originalSnapshot && typeof currentAnalysis.originalSnapshot === "object") {
        return currentAnalysis.originalSnapshot;
    }
    return {
        projectTitle: currentAnalysis.projectTitle || fallbackTitle || "Untitled Project Brief",
        brief: JSON.parse(JSON.stringify(currentAnalysis.brief || {})),
        confirmed: JSON.parse(JSON.stringify(currentAnalysis.confirmed || [])),
        unclear: [...(currentAnalysis.unclear || [])],
        missing: [...(currentAnalysis.missing || [])],
        questions: [...(currentAnalysis.questions || [])]
    };
}

async function updateUserAnalysis({ userId, analysisId, updates = {} }) {
    const existing = await getUserAnalysisById({ userId, analysisId });
    if (!existing) return null;

    const currentAnalysis = existing.analysis && typeof existing.analysis === "object" ? existing.analysis : {};
    const originalSnapshot = ensureOriginalSnapshot(currentAnalysis, existing.projectTitle);
    const currentBrief = currentAnalysis.brief && typeof currentAnalysis.brief === "object" ? currentAnalysis.brief : {};
    const briefPatch = updates.brief && typeof updates.brief === "object" ? updates.brief : {};

    const nextBriefInput = {
        ...currentBrief,
        ...briefPatch
    };
    if (briefPatch.objectives !== undefined && briefPatch.objective === undefined) {
        delete nextBriefInput.objective;
    } else if (briefPatch.objective !== undefined && briefPatch.objectives === undefined) {
        delete nextBriefInput.objectives;
    }

    const hasChecklistPatch = Array.isArray(updates.checklist);
    const hasBriefEdit = updates.projectTitle !== undefined || updates.brief !== undefined;
    const updatedAnalysis = formatAnalysisBrief({
        ...currentAnalysis,
        originalSnapshot,
        briefEdited: hasBriefEdit ? true : Boolean(currentAnalysis.briefEdited),
        projectTitle: updates.projectTitle !== undefined ? updates.projectTitle : (currentAnalysis.projectTitle || existing.projectTitle),
        brief: nextBriefInput,
        checklist: hasChecklistPatch ? updates.checklist : currentAnalysis.checklist,
        checklistCustomized: hasChecklistPatch ? true : Boolean(currentAnalysis.checklistCustomized),
        editedAt: new Date().toISOString()
    }, {
        preserveChecklist: true,
        preserveEmptyChecklist: hasChecklistPatch || Boolean(currentAnalysis.checklistCustomized)
    });

    return persistUpdatedAnalysisResult({ userId, analysisId, existing, updatedAnalysis });
}

async function addRequirementItem({ userId, analysisId, item = {} }) {
    const existing = await getUserAnalysisById({ userId, analysisId });
    if (!existing) return null;

    const currentAnalysis = existing.analysis && typeof existing.analysis === "object" ? existing.analysis : {};
    const originalSnapshot = ensureOriginalSnapshot(currentAnalysis, existing.projectTitle);
    const formattedCurrent = formatAnalysisBrief(currentAnalysis, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });
    const currentConfirmed = Array.isArray(formattedCurrent.confirmed) ? formattedCurrent.confirmed : [];

    const newItem = {
        id: `req-manual-${crypto.randomUUID().slice(0, 8)}`,
        text: String(item.text || "").trim(),
        evidence: {
            quote: String(item.quote || "").trim(),
            sourceType: item.sourceType || "conversation",
            filename: item.sourceType === "conversation" ? null : (item.filename || null),
            pageNumber: item.sourceType === "document" ? (item.pageNumber || null) : null
        },
        isManual: true,
        userEdited: true,
        needsReverification: true,
        verificationStatus: "unverified",
        verificationReason: "Added manually by user; original client source quote has not been verified."
    };

    const updatedAnalysis = formatAnalysisBrief({
        ...formattedCurrent,
        originalSnapshot,
        confirmed: [...currentConfirmed, newItem],
        editedAt: new Date().toISOString()
    }, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });

    const saved = await persistUpdatedAnalysisResult({ userId, analysisId, existing, updatedAnalysis });
    return saved ? { item: saved, requirementItem: newItem } : null;
}

async function updateRequirementItem({ userId, analysisId, reqId, updates = {} }) {
    const existing = await getUserAnalysisById({ userId, analysisId });
    if (!existing) return null;

    const currentAnalysis = existing.analysis && typeof existing.analysis === "object" ? existing.analysis : {};
    const originalSnapshot = ensureOriginalSnapshot(currentAnalysis, existing.projectTitle);
    const formattedCurrent = formatAnalysisBrief(currentAnalysis, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });
    const currentConfirmed = Array.isArray(formattedCurrent.confirmed) ? formattedCurrent.confirmed : [];

    const targetIndex = currentConfirmed.findIndex((entry) => String(entry.id) === String(reqId));
    if (targetIndex === -1) {
        const err = new Error("Requirement not found.");
        err.statusCode = 404;
        err.code = "REQUIREMENT_NOT_FOUND";
        throw err;
    }

    const entry = currentConfirmed[targetIndex];
    const originalText = entry.originalText || (entry.isManual ? "" : entry.text);
    const nextText = updates.text !== undefined ? String(updates.text).trim() : entry.text;

    let updatedEntry;
    if (updates.action === "reverify" && updates.text === undefined) {
        const hasQuote = Boolean(entry.evidence?.quote && entry.evidence.quote.trim());
        const stillDivergent = entry.isManual
            ? true
            : detectMaterialRequirementEdit(originalText, entry.text);
        if (!hasQuote || stillDivergent) {
            updatedEntry = {
                ...entry,
                originalText,
                needsReverification: true,
                verificationStatus: hasQuote ? "needs_reverification" : "unverified",
                verificationReason: hasQuote
                    ? "Edited requirement still materially differs from the original verified wording and cannot be auto-verified."
                    : "No verified source quote is attached to this requirement."
            };
        } else {
            updatedEntry = {
                ...entry,
                originalText,
                needsReverification: false,
                verificationStatus: "verified",
                verificationReason: "Requirement matches original verified wording and quote."
            };
        }
    } else {
        const userEdited = entry.isManual ? true : nextText !== originalText;
        const materiallyChanged = entry.isManual
            ? true
            : detectMaterialRequirementEdit(originalText, nextText);

        updatedEntry = {
            ...entry,
            text: nextText,
            ...(originalText ? { originalText } : {}),
            evidence: entry.evidence,
            userEdited,
            needsReverification: materiallyChanged,
            verificationStatus: entry.isManual
                ? "unverified"
                : (materiallyChanged ? "needs_reverification" : "verified"),
            verificationReason: entry.isManual
                ? "Manually added requirement; unverified against original source."
                : (materiallyChanged
                    ? "Requirement meaning was materially edited and requires re-verification against the original client quote."
                    : (userEdited ? "Minor wording edit; original meaning and verified quote preserved." : ""))
        };
    }

    const nextConfirmed = currentConfirmed.map((it, idx) => (idx === targetIndex ? updatedEntry : it));
    const updatedAnalysis = formatAnalysisBrief({
        ...formattedCurrent,
        originalSnapshot,
        confirmed: nextConfirmed,
        editedAt: new Date().toISOString()
    }, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });

    const saved = await persistUpdatedAnalysisResult({ userId, analysisId, existing, updatedAnalysis });
    return saved ? { item: saved, requirementItem: updatedEntry } : null;
}

async function deleteRequirementItem({ userId, analysisId, reqId }) {
    const existing = await getUserAnalysisById({ userId, analysisId });
    if (!existing) return null;

    const currentAnalysis = existing.analysis && typeof existing.analysis === "object" ? existing.analysis : {};
    const originalSnapshot = ensureOriginalSnapshot(currentAnalysis, existing.projectTitle);
    const formattedCurrent = formatAnalysisBrief(currentAnalysis, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });
    const currentConfirmed = Array.isArray(formattedCurrent.confirmed) ? formattedCurrent.confirmed : [];

    if (!currentConfirmed.some((entry) => String(entry.id) === String(reqId))) {
        const err = new Error("Requirement not found.");
        err.statusCode = 404;
        err.code = "REQUIREMENT_NOT_FOUND";
        throw err;
    }

    const nextConfirmed = currentConfirmed.filter((entry) => String(entry.id) !== String(reqId));
    const updatedAnalysis = formatAnalysisBrief({
        ...formattedCurrent,
        originalSnapshot,
        confirmed: nextConfirmed,
        editedAt: new Date().toISOString()
    }, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });

    return persistUpdatedAnalysisResult({ userId, analysisId, existing, updatedAnalysis });
}

async function addChecklistItem({ userId, analysisId, item = {} }) {
    const existing = await getUserAnalysisById({ userId, analysisId });
    if (!existing) return null;

    const currentAnalysis = existing.analysis && typeof existing.analysis === "object" ? existing.analysis : {};
    const formattedCurrent = formatAnalysisBrief(currentAnalysis, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });
    const currentList = Array.isArray(formattedCurrent.checklist) ? formattedCurrent.checklist : [];

    const newKey = normalizeTitleKey(item.title);
    if (currentList.some((entry) => normalizeTitleKey(entry.title) === newKey)) {
        const err = new Error("A checklist task with this title already exists.");
        err.statusCode = 409;
        err.code = "DUPLICATE_CHECKLIST_ITEM";
        throw err;
    }

    const newItem = normalizeChecklistItem({
        ...item,
        id: `chk-${crypto.randomUUID().slice(0, 8)}`,
        isManual: true,
        isNew: false
    }, currentList.length);

    const updatedAnalysis = formatAnalysisBrief({
        ...formattedCurrent,
        checklist: [...currentList, newItem],
        checklistCustomized: true,
        editedAt: new Date().toISOString()
    }, {
        preserveChecklist: true,
        preserveEmptyChecklist: true
    });

    const saved = await persistUpdatedAnalysisResult({ userId, analysisId, existing, updatedAnalysis });
    return saved ? { item: saved, checklistItem: newItem } : null;
}

async function updateChecklistItem({ userId, analysisId, itemId, updates = {} }) {
    const existing = await getUserAnalysisById({ userId, analysisId });
    if (!existing) return null;

    const currentAnalysis = existing.analysis && typeof existing.analysis === "object" ? existing.analysis : {};
    const formattedCurrent = formatAnalysisBrief(currentAnalysis, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });
    const currentList = Array.isArray(formattedCurrent.checklist) ? formattedCurrent.checklist : [];

    const targetIndex = currentList.findIndex((entry) => String(entry.id) === String(itemId));
    if (targetIndex === -1) {
        const err = new Error("Checklist task not found.");
        err.statusCode = 404;
        err.code = "CHECKLIST_ITEM_NOT_FOUND";
        throw err;
    }

    if (updates.title !== undefined) {
        const nextKey = normalizeTitleKey(updates.title);
        const dup = currentList.some((entry, idx) => idx !== targetIndex && normalizeTitleKey(entry.title) === nextKey);
        if (dup) {
            const err = new Error("Another checklist task with this title already exists.");
            err.statusCode = 409;
            err.code = "DUPLICATE_CHECKLIST_ITEM";
            throw err;
        }
    }

    const existingEntry = currentList[targetIndex];
    const updatedEntry = normalizeChecklistItem({
        ...existingEntry,
        ...updates,
        id: existingEntry.id,
        isManual: existingEntry.isManual,
        isNew: existingEntry.isNew
    }, targetIndex);

    const nextList = currentList.map((entry, idx) => (idx === targetIndex ? updatedEntry : entry));
    const updatedAnalysis = formatAnalysisBrief({
        ...formattedCurrent,
        checklist: nextList,
        checklistCustomized: true,
        editedAt: new Date().toISOString()
    }, {
        preserveChecklist: true,
        preserveEmptyChecklist: true
    });

    const saved = await persistUpdatedAnalysisResult({ userId, analysisId, existing, updatedAnalysis });
    return saved ? { item: saved, checklistItem: updatedEntry } : null;
}

async function deleteChecklistItem({ userId, analysisId, itemId }) {
    const existing = await getUserAnalysisById({ userId, analysisId });
    if (!existing) return null;

    const currentAnalysis = existing.analysis && typeof existing.analysis === "object" ? existing.analysis : {};
    const formattedCurrent = formatAnalysisBrief(currentAnalysis, {
        preserveChecklist: true,
        preserveEmptyChecklist: Boolean(currentAnalysis.checklistCustomized)
    });
    const currentList = Array.isArray(formattedCurrent.checklist) ? formattedCurrent.checklist : [];

    if (!currentList.some((entry) => String(entry.id) === String(itemId))) {
        const err = new Error("Checklist task not found.");
        err.statusCode = 404;
        err.code = "CHECKLIST_ITEM_NOT_FOUND";
        throw err;
    }

    const nextList = currentList.filter((entry) => String(entry.id) !== String(itemId));
    const updatedAnalysis = formatAnalysisBrief({
        ...formattedCurrent,
        checklist: nextList,
        checklistCustomized: true,
        editedAt: new Date().toISOString()
    }, {
        preserveChecklist: true,
        preserveEmptyChecklist: true
    });

    return persistUpdatedAnalysisResult({ userId, analysisId, existing, updatedAnalysis });
}

async function deleteUserAnalysis({ userId, analysisId }) {
    const mode = db.requirePersistentDatabase();

    if (mode === "mysql") {
        const res = await db.query(
            `DELETE FROM brief_analyses WHERE id = ? AND user_id = ?`,
            [String(analysisId), String(userId)],
            { resourceName: "brief_analyses" }
        );
        return Number(res?.affectedRows || 0) > 0;
    }

    db.prepare("DELETE FROM checklist_items WHERE analysis_id = ? AND user_id = ?").run(String(analysisId), String(userId));
    const result = db.prepare(`
        DELETE FROM analyses
        WHERE id = ? AND user_id = ?
    `).run(analysisId, String(userId));

    return result.changes > 0;
}

async function deleteAllUserRecords(userId) {
    const mode = db.getDatabaseMode();

    if (mode === "mysql") {
        await db.withTransaction(async (tx) => {
            await tx.query("DELETE FROM checklist_items WHERE user_id = ?", [String(userId)]);
            await tx.query("DELETE FROM brief_analyses WHERE user_id = ?", [String(userId)]);
            await tx.query("DELETE FROM chat_messages WHERE user_id = ?", [String(userId)]);
            await tx.query("DELETE FROM chat_conversations WHERE user_id = ?", [String(userId)]);
            await tx.query("DELETE FROM analysis_idempotency WHERE user_id = ?", [String(userId)]);
            await tx.query("DELETE FROM otp_challenges WHERE user_id = ?", [String(userId)]);
            await tx.query("DELETE FROM profiles WHERE id = ?", [String(userId)]);
        }, { resourceName: "user cleanup" });
        return;
    }

    if (mode === "sqlite") {
        db.prepare("DELETE FROM checklist_items WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM analyses WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM chat_messages WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM chat_conversations WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM analysis_idempotency WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM otp_challenges WHERE user_id = ?").run(String(userId));
        db.prepare("DELETE FROM profiles WHERE id = ?").run(String(userId));
    }
}

module.exports = {
    saveAnalysis,
    saveAnalysisWithChatExchange,
    linkAnalysisToConversation,
    getUserAnalyses,
    getUserAnalysisById,
    getLatestAnalysisByConversation,
    updateUserAnalysis,
    addRequirementItem,
    updateRequirementItem,
    deleteRequirementItem,
    addChecklistItem,
    updateChecklistItem,
    deleteChecklistItem,
    deleteUserAnalysis,
    deleteAllUserRecords
};
