const { z } = require("zod");
const db = require("../config/database");
const {
    briefEditSchema,
    checklistCreateSchema,
    checklistUpdateSchema,
    requirementCreateSchema,
    requirementUpdateSchema
} = require("../validators/analysis.schema");
const {
    getUserAnalyses,
    getUserAnalysisById,
    updateUserAnalysis,
    addRequirementItem,
    updateRequirementItem,
    deleteRequirementItem,
    addChecklistItem,
    updateChecklistItem,
    deleteChecklistItem,
    deleteUserAnalysis
} = require("../services/developerBriefService");
const chatService = require("../services/chatService");

const uuidSchema = z.string().trim().uuid();

function parseAnalysisId(rawId) {
    const trimmed = String(rawId || "").trim();
    const uuidParsed = uuidSchema.safeParse(trimmed);
    if (uuidParsed.success) {
        return uuidParsed.data;
    }

    if (db.getDatabaseMode() === "sqlite" && /^\d+$/.test(trimmed)) {
        const num = Number(trimmed);
        if (Number.isInteger(num) && num > 0) {
            return num;
        }
    }

    return null;
}

async function listHistory(req, res, next) {
    try {
        const items = await getUserAnalyses({
            accessToken: req.accessToken,
            userId: req.user.id
        });
        return res.json({
            success: true,
            items
        });
    } catch (err) {
        next(err);
    }
}

async function getHistoryItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        if (!analysisId) {
            return res.status(400).json({
                success: false,
                error: "Invalid analysis ID."
            });
        }

        const item = await getUserAnalysisById({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId
        });
        if (!item) {
            return res.status(404).json({
                success: false,
                error: "Analysis not found."
            });
        }

        return res.json({
            success: true,
            item
        });
    } catch (err) {
        next(err);
    }
}

async function updateHistoryItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        if (!analysisId) {
            return res.status(400).json({
                success: false,
                error: "Invalid analysis ID."
            });
        }

        const parsed = briefEditSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                error: parsed.error.errors[0].message
            });
        }

        const updated = await updateUserAnalysis({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId,
            updates: parsed.data
        });
        if (!updated) {
            return res.status(404).json({
                success: false,
                error: "Analysis not found."
            });
        }

        await syncUpdatedAnalysisToChat(req, updated, analysisId);

        return res.json({
            success: true,
            item: updated
        });
    } catch (err) {
        next(err);
    }
}

async function deleteHistoryItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        if (!analysisId) {
            return res.status(400).json({
                success: false,
                error: "Invalid analysis ID."
            });
        }

        const deleted = await deleteUserAnalysis({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId
        });
        if (!deleted) {
            return res.status(404).json({
                success: false,
                error: "Analysis not found."
            });
        }

        return res.json({
            success: true,
            message: "Analysis deleted."
        });
    } catch (err) {
        next(err);
    }
}

async function syncUpdatedAnalysisToChat(req, updated, analysisId) {
    if (updated?.conversationId && typeof chatService.syncEditedBriefToConversation === "function") {
        await chatService.syncEditedBriefToConversation({
            accessToken: req.accessToken,
            userId: req.user?.id,
            conversationId: updated.conversationId,
            analysisId,
            updatedAnalysis: updated.analysis
        }).catch(() => {});
    }
}

async function addHistoryChecklistItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        if (!analysisId) {
            return res.status(400).json({ success: false, error: "Invalid analysis ID." });
        }

        const parsed = checklistCreateSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ success: false, error: parsed.error.errors[0].message });
        }

        const result = await addChecklistItem({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId,
            item: parsed.data
        });
        if (!result) {
            return res.status(404).json({ success: false, error: "Analysis not found." });
        }

        await syncUpdatedAnalysisToChat(req, result.item, analysisId);
        return res.status(201).json({
            success: true,
            item: result.item,
            checklistItem: result.checklistItem
        });
    } catch (err) {
        next(err);
    }
}

async function updateHistoryChecklistItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        const itemId = String(req.params.itemId || "").trim();
        if (!analysisId || !itemId) {
            return res.status(400).json({ success: false, error: "Invalid analysis or checklist item ID." });
        }

        const parsed = checklistUpdateSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ success: false, error: parsed.error.errors[0].message });
        }

        const result = await updateChecklistItem({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId,
            itemId,
            updates: parsed.data
        });
        if (!result) {
            return res.status(404).json({ success: false, error: "Analysis not found." });
        }

        await syncUpdatedAnalysisToChat(req, result.item, analysisId);
        return res.json({
            success: true,
            item: result.item,
            checklistItem: result.checklistItem
        });
    } catch (err) {
        next(err);
    }
}

async function deleteHistoryChecklistItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        const itemId = String(req.params.itemId || "").trim();
        if (!analysisId || !itemId) {
            return res.status(400).json({ success: false, error: "Invalid analysis or checklist item ID." });
        }

        const updated = await deleteChecklistItem({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId,
            itemId
        });
        if (!updated) {
            return res.status(404).json({ success: false, error: "Analysis not found." });
        }

        await syncUpdatedAnalysisToChat(req, updated, analysisId);
        return res.json({
            success: true,
            item: updated
        });
    } catch (err) {
        next(err);
    }
}

async function addHistoryRequirementItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        if (!analysisId) {
            return res.status(400).json({ success: false, error: "Invalid analysis ID." });
        }

        const parsed = requirementCreateSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ success: false, error: parsed.error.errors[0].message });
        }

        const result = await addRequirementItem({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId,
            item: parsed.data
        });
        if (!result) {
            return res.status(404).json({ success: false, error: "Analysis not found." });
        }

        await syncUpdatedAnalysisToChat(req, result.item, analysisId);
        return res.status(201).json({
            success: true,
            item: result.item,
            requirementItem: result.requirementItem
        });
    } catch (err) {
        next(err);
    }
}

async function updateHistoryRequirementItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        const reqId = String(req.params.reqId || "").trim();
        if (!analysisId || !reqId) {
            return res.status(400).json({ success: false, error: "Invalid analysis or requirement ID." });
        }

        const parsed = requirementUpdateSchema.safeParse(req.body || {});
        if (!parsed.success) {
            return res.status(400).json({ success: false, error: parsed.error.errors[0].message });
        }

        const result = await updateRequirementItem({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId,
            reqId,
            updates: parsed.data
        });
        if (!result) {
            return res.status(404).json({ success: false, error: "Analysis not found." });
        }

        await syncUpdatedAnalysisToChat(req, result.item, analysisId);
        return res.json({
            success: true,
            item: result.item,
            requirementItem: result.requirementItem
        });
    } catch (err) {
        next(err);
    }
}

async function deleteHistoryRequirementItem(req, res, next) {
    try {
        const analysisId = parseAnalysisId(req.params.id);
        const reqId = String(req.params.reqId || "").trim();
        if (!analysisId || !reqId) {
            return res.status(400).json({ success: false, error: "Invalid analysis or requirement ID." });
        }

        const updated = await deleteRequirementItem({
            accessToken: req.accessToken,
            userId: req.user.id,
            analysisId,
            reqId
        });
        if (!updated) {
            return res.status(404).json({ success: false, error: "Analysis not found." });
        }

        await syncUpdatedAnalysisToChat(req, updated, analysisId);
        return res.json({
            success: true,
            item: updated
        });
    } catch (err) {
        next(err);
    }
}

module.exports = {
    listHistory,
    getHistoryItem,
    updateHistoryItem,
    addHistoryRequirementItem,
    updateHistoryRequirementItem,
    deleteHistoryRequirementItem,
    addHistoryChecklistItem,
    updateHistoryChecklistItem,
    deleteHistoryChecklistItem,
    deleteHistoryItem
};
