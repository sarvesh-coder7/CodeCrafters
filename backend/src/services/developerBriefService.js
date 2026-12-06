const db = require("../config/database");

function saveAnalysis({ userId, conversation, attachmentNames, analysis, providerUsed }) {
    const preview = (conversation || "").trim().slice(0, 200);
    const result = db.prepare(`
        INSERT INTO analyses (user_id, project_title, conversation_preview, attachment_names, result_json, provider_used)
        VALUES (?, ?, ?, ?, ?, ?)
    `).run(
        userId,
        analysis.projectTitle || "Untitled Project Brief",
        preview,
        JSON.stringify(attachmentNames || []),
        JSON.stringify(analysis),
        providerUsed || ""
    );

    return Number(result.lastInsertRowid);
}

function getUserAnalyses(userId) {
    const rows = db.prepare(`
        SELECT id, project_title, conversation_preview, attachment_names, provider_used, created_at
        FROM analyses
        WHERE user_id = ?
        ORDER BY datetime(created_at) DESC, id DESC
    `).all(userId);

    return rows.map(row => ({
        id: row.id,
        projectTitle: row.project_title,
        conversationPreview: row.conversation_preview,
        attachmentNames: JSON.parse(row.attachment_names || "[]"),
        providerUsed: row.provider_used,
        createdAt: row.created_at
    }));
}

function getUserAnalysisById(userId, analysisId) {
    const row = db.prepare(`
        SELECT id, user_id, project_title, conversation_preview, attachment_names, result_json, provider_used, created_at
        FROM analyses
        WHERE id = ? AND user_id = ?
    `).get(analysisId, userId);

    if (!row) return null;

    return {
        id: row.id,
        projectTitle: row.project_title,
        conversationPreview: row.conversation_preview,
        attachmentNames: JSON.parse(row.attachment_names || "[]"),
        providerUsed: row.provider_used,
        createdAt: row.created_at,
        analysis: JSON.parse(row.result_json)
    };
}

function deleteUserAnalysis(userId, analysisId) {
    const result = db.prepare(`
        DELETE FROM analyses
        WHERE id = ? AND user_id = ?
    `).run(analysisId, userId);

    return result.changes > 0;
}

module.exports = {
    saveAnalysis,
    getUserAnalyses,
    getUserAnalysisById,
    deleteUserAnalysis
};
