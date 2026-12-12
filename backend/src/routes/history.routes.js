const express = require("express");
const { authenticate } = require("../middleware/auth.middleware");
const historyController = require("../controllers/history.controller");

const router = express.Router();

router.get("/history", authenticate, historyController.listHistory);
router.get("/history/:id", authenticate, historyController.getHistoryItem);
router.patch("/history/:id", authenticate, historyController.updateHistoryItem);
router.post("/history/:id/requirements", authenticate, historyController.addHistoryRequirementItem);
router.patch("/history/:id/requirements/:reqId", authenticate, historyController.updateHistoryRequirementItem);
router.delete("/history/:id/requirements/:reqId", authenticate, historyController.deleteHistoryRequirementItem);
router.post("/history/:id/checklist", authenticate, historyController.addHistoryChecklistItem);
router.patch("/history/:id/checklist/:itemId", authenticate, historyController.updateHistoryChecklistItem);
router.delete("/history/:id/checklist/:itemId", authenticate, historyController.deleteHistoryChecklistItem);
router.delete("/history/:id", authenticate, historyController.deleteHistoryItem);

module.exports = router;
