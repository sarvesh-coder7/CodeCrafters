const crypto = require("crypto");
const db = require("../config/database");
const { getUserOrAdminClient, classifySupabaseError } = require("../config/supabase");
const { formatAnalysisBrief } = require("../utils/briefFormatter");
const {
    normalizeTitleKey,
    normalizeChecklistItem,
    calculateChecklistProgress
} = require("../utils/checklistUtils");
const { detectMaterialRequirementEdit } = require("../utils/sourceEvidence");
const { generateConversationTitle } = require("./chatService");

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

function buildChecklistPayload(checklist = []) {
    if (!Array.isArray(checklist) || checklist.length === 0) return [];
    return checklist
        .map((rawItem, idx) => normalizeChecklistItem(rawItem, idx))
        .filter(Boolean)
        .map((item) => ({
            id: String(item.id),
            title: String(item.title).slice(0, 255),
            description: String(item.description || ""),
            category: item.category,
            priority: item.priority,
            status: item.status,
            sourceRequirementId: item.sourceRequirementId ? String(item.sourceRequirementId).slice(0, 64) : null,
            reason: String(item.reason || "").slice(0, 500),
            isManual: Boolean(item.isManual),
            isNew: Boolean(item.isNew)
        }));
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
    accessToken = null,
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

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const analysisId = analysis?.analysisId ? String(analysis.analysisId) : crypto.randomUUID();
        const { data, error } = await client.rpc("save_analysis_tx", {
            p_user_id: String(userId),
            p_conversation_id: conversationId ? String(conversationId) : null,
            p_project_title: projectTitle,
            p_conversation_preview: preview,
            p_attachment_names: Array.isArray(attachmentNames) ? attachmentNames : [],
            p_original_snapshot: analysis?.originalSnapshot || null,
            p_result_json: analysis || {},
            p_brief_edited: Boolean(analysis?.briefEdited),
            p_provider_used: providerUsed || "",
            p_checklist_items: buildChecklistPayload(checklist),
            p_analysis_id: analysisId
        });

        if (error) {
            throw classifySupabaseError(error, "brief_analyses");
        }
        return data || analysisId;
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
    accessToken = null,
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
    const normalizedAttachments = Array.isArray(attachmentNames) ? attachmentNames : [];
    const serializedAttachments = JSON.stringify(normalizedAttachments);
    const serializedResult = JSON.stringify(analysis || {});
    const userDisplayContent = conversation || (normalizedAttachments.length ? `Uploaded files: ${normalizedAttachments.join(", ")}` : "Project requirements");

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const analysisId = crypto.randomUUID();
        const convTitle = generateConversationTitle(projectTitle || conversation, normalizedAttachments);
        const assistantPayload = {
            analysisId,
            providerUsed,
            primaryProvider,
            usedFallback,
            ...(fallbackNotice ? { fallbackNotice } : {}),
            ...analysis
        };

        const { data, error } = await client.rpc("save_analysis_with_chat_exchange_tx", {
            p_user_id: String(userId),
            p_conversation_id: conversationId ? String(conversationId) : null,
            p_conversation_title: convTitle,
            p_project_title: projectTitle,
            p_conversation_preview: preview,
            p_attachment_names: normalizedAttachments,
            p_original_snapshot: analysis?.originalSnapshot || null,
            p_result_json: analysis || {},
            p_brief_edited: Boolean(analysis?.briefEdited),
            p_provider_used: providerUsed || "",
            p_user_message_content: userDisplayContent,
            p_assistant_payload: assistantPayload,
            p_checklist_items: buildChecklistPayload(checklist),
            p_analysis_id: analysisId
        });

        if (error) {
            throw classifySupabaseError(error, "brief_analyses");
        }

        const row = Array.isArray(data) ? data[0] : data;
        return {
            analysisId: row.analysis_id,
            conversation: {
                id: row.conversation_id,
                title: row.conversation_title
            }
        };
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

async function linkAnalysisToConversation({ accessToken = null, userId, analysisId, conversationId }) {
    if (!analysisId || !conversationId) return;
    const mode = db.getDatabaseMode();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { error } = await client
            .from("brief_analyses")
            .update({
                conversation_id: String(conversationId),
                updated_at: new Date().toISOString()
            })
            .eq("id", String(analysisId))
            .eq("user_id", String(userId));

        if (error) {
            throw classifySupabaseError(error, "brief_analyses");
        }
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

async function getUserAnalyses({ accessToken = null, userId } = {}) {
    const mode = db.requirePersistentDatabase();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data, error } = await client
            .from("brief_analyses")
            .select("id, conversation_id, project_title, conversation_preview, attachment_names, provider_used, created_at, updated_at")
            .eq("user_id", String(userId))
            .order("created_at", { ascending: false });

        if (error) {
            throw classifySupabaseError(error, "brief_analyses");
        }

        return (data || []).map((row) => ({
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

async function getUserAnalysisById({ accessToken = null, userId, analysisId }) {
    const mode = db.requirePersistentDatabase();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data: row, error } = await client
            .from("brief_analyses")
            .select("id, user_id, conversation_id, project_title, conversation_preview, attachment_names, original_snapshot, result_json, brief_edited, provider_used, created_at, updated_at")
            .eq("id", String(analysisId))
            .eq("user_id", String(userId))
            .maybeSingle();

        if (error) {
            throw classifySupabaseError(error, "brief_analyses");
        }
        if (!row) return null;

        const { data: checklistRows, error: chkErr } = await client
            .from("checklist_items")
            .select("id, title, description, category, priority, status, source_requirement_id, reason, is_manual, is_new")
            .eq("analysis_id", String(analysisId))
            .eq("user_id", String(userId))
            .order("sort_order", { ascending: true });

        if (chkErr) {
            throw classifySupabaseError(chkErr, "checklist_items");
        }

        const parsedResult = parseResultJson(row.result_json);
        const safeChecklistRows = checklistRows || [];
        const hydrated = parsedResult?.checklistCustomized && safeChecklistRows.length === 0
            ? { ...parsedResult, checklist: [], checklistProgress: calculateChecklistProgress([]) }
            : hydrateAnalysisWithChecklist(parsedResult, safeChecklistRows);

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

async function getLatestAnalysisByConversation({ accessToken = null, userId, conversationId }) {
    if (!conversationId) return null;
    const mode = db.getDatabaseMode();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data: row, error } = await client
            .from("brief_analyses")
            .select("id, user_id, conversation_id, project_title, conversation_preview, attachment_names, original_snapshot, result_json, brief_edited, provider_used, created_at, updated_at")
            .eq("conversation_id", String(conversationId))
            .eq("user_id", String(userId))
            .order("created_at", { ascending: false })
            .limit(1)
            .maybeSingle();

        if (error) {
            throw classifySupabaseError(error, "brief_analyses");
        }
        if (!row) return null;

        const { data: checklistRows, error: chkErr } = await client
            .from("checklist_items")
            .select("id, title, description, category, priority, status, source_requirement_id, reason, is_manual, is_new")
            .eq("analysis_id", String(row.id))
            .eq("user_id", String(userId))
            .order("sort_order", { ascending: true });

        if (chkErr) {
            throw classifySupabaseError(chkErr, "checklist_items");
        }

        const parsedResult = parseResultJson(row.result_json);
        const safeChecklistRows = checklistRows || [];
        const hydrated = parsedResult?.checklistCustomized && safeChecklistRows.length === 0
            ? { ...parsedResult, checklist: [], checklistProgress: calculateChecklistProgress([]) }
            : hydrateAnalysisWithChecklist(parsedResult, safeChecklistRows);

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

async function persistUpdatedAnalysisResult({ accessToken = null, userId, analysisId, existing, updatedAnalysis }) {
    const mode = db.requirePersistentDatabase();
    const checklist = Array.isArray(updatedAnalysis?.checklist) ? updatedAnalysis.checklist : [];

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const checklistPayload = buildChecklistPayload(checklist);

        const { data, error } = await client.rpc("persist_updated_analysis_tx", {
            p_user_id: String(userId),
            p_analysis_id: String(analysisId),
            p_project_title: String(updatedAnalysis.projectTitle).slice(0, 255),
            p_original_snapshot: updatedAnalysis.originalSnapshot || null,
            p_result_json: updatedAnalysis,
            p_brief_edited: Boolean(updatedAnalysis.briefEdited),
            p_checklist_items: checklistPayload,
            p_sync_chat: Boolean(existing?.conversationId)
        });

        if (error) {
            throw classifySupabaseError(error, "brief_analyses");
        }

        const updatedRow = Array.isArray(data) ? data[0] : data;
        if (!updatedRow) return null;

        // Prune any checklist items removed in this update
        const keepIds = new Set(checklistPayload.map((it) => String(it.id)));
        const { data: existingIdsRows, error: listIdsErr } = await client
            .from("checklist_items")
            .select("id")
            .eq("analysis_id", String(analysisId))
            .eq("user_id", String(userId));

        if (listIdsErr) {
            throw classifySupabaseError(listIdsErr, "checklist_items");
        }

        const removedIds = (existingIdsRows || [])
            .map((r) => String(r.id))
            .filter((id) => !keepIds.has(id));

        if (removedIds.length > 0) {
            const { error: delErr } = await client
                .from("checklist_items")
                .delete()
                .eq("analysis_id", String(analysisId))
                .eq("user_id", String(userId))
                .in("id", removedIds);

            if (delErr) {
                throw classifySupabaseError(delErr, "checklist_items");
            }
        }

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

async function updateUserAnalysis({ accessToken = null, userId, analysisId, updates = {} }) {
    const existing = await getUserAnalysisById({ accessToken, userId, analysisId });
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

    return persistUpdatedAnalysisResult({ accessToken, userId, analysisId, existing, updatedAnalysis });
}

async function addRequirementItem({ accessToken = null, userId, analysisId, item = {} }) {
    const existing = await getUserAnalysisById({ accessToken, userId, analysisId });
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

    const saved = await persistUpdatedAnalysisResult({ accessToken, userId, analysisId, existing, updatedAnalysis });
    return saved ? { item: saved, requirementItem: newItem } : null;
}

async function updateRequirementItem({ accessToken = null, userId, analysisId, reqId, updates = {} }) {
    const existing = await getUserAnalysisById({ accessToken, userId, analysisId });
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

    const saved = await persistUpdatedAnalysisResult({ accessToken, userId, analysisId, existing, updatedAnalysis });
    return saved ? { item: saved, requirementItem: updatedEntry } : null;
}

async function deleteRequirementItem({ accessToken = null, userId, analysisId, reqId }) {
    const existing = await getUserAnalysisById({ accessToken, userId, analysisId });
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

    return persistUpdatedAnalysisResult({ accessToken, userId, analysisId, existing, updatedAnalysis });
}

async function addChecklistItem({ accessToken = null, userId, analysisId, item = {} }) {
    const existing = await getUserAnalysisById({ accessToken, userId, analysisId });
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

    const saved = await persistUpdatedAnalysisResult({ accessToken, userId, analysisId, existing, updatedAnalysis });
    return saved ? { item: saved, checklistItem: newItem } : null;
}

async function updateChecklistItem({ accessToken = null, userId, analysisId, itemId, updates = {} }) {
    const existing = await getUserAnalysisById({ accessToken, userId, analysisId });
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

    const saved = await persistUpdatedAnalysisResult({ accessToken, userId, analysisId, existing, updatedAnalysis });
    return saved ? { item: saved, checklistItem: updatedEntry } : null;
}

async function deleteChecklistItem({ accessToken = null, userId, analysisId, itemId }) {
    const existing = await getUserAnalysisById({ accessToken, userId, analysisId });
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

    return persistUpdatedAnalysisResult({ accessToken, userId, analysisId, existing, updatedAnalysis });
}

async function deleteUserAnalysis({ accessToken = null, userId, analysisId }) {
    const mode = db.requirePersistentDatabase();

    if (mode === "supabase") {
        const client = getUserOrAdminClient(accessToken);
        const { data, error } = await client
            .from("brief_analyses")
            .delete()
            .eq("id", String(analysisId))
            .eq("user_id", String(userId))
            .select("id");

        if (error) {
            throw classifySupabaseError(error, "brief_analyses");
        }
        return Array.isArray(data) && data.length > 0;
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

    if (mode === "supabase") {
        const admin = getUserOrAdminClient(null);
        const uid = String(userId);
        const tables = [
            { table: "checklist_items", col: "user_id" },
            { table: "brief_analyses", col: "user_id" },
            { table: "chat_messages", col: "user_id" },
            { table: "chat_conversations", col: "user_id" },
            { table: "analysis_idempotency", col: "user_id" },
            { table: "otp_challenges", col: "user_id" },
            { table: "profiles", col: "id" }
        ];

        for (const { table, col } of tables) {
            const { error } = await admin.from(table).delete().eq(col, uid);
            if (error) {
                throw classifySupabaseError(error, table);
            }
        }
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
