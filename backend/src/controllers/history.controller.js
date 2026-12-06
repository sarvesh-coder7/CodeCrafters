const {
    getUserAnalyses,
    getUserAnalysisById,
    deleteUserAnalysis
} = require("../services/developerBriefService");

function listHistory(req, res, next) {
    try {
        const items = getUserAnalyses(req.user.id);
        return res.json({
            success: true,
            items
        });
    } catch (err) {
        next(err);
    }
}

function getHistoryItem(req, res, next) {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                success: false,
                error: "Invalid analysis ID."
            });
        }

        const item = getUserAnalysisById(req.user.id, id);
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

function deleteHistoryItem(req, res, next) {
    try {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                success: false,
                error: "Invalid analysis ID."
            });
        }

        const deleted = deleteUserAnalysis(req.user.id, id);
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

module.exports = {
    listHistory,
    getHistoryItem,
    deleteHistoryItem
};
