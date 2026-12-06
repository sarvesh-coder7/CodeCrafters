const express = require("express");
const { authenticate } = require("../middleware/auth.middleware");
const historyController = require("../controllers/history.controller");

const router = express.Router();

router.get("/history", authenticate, historyController.listHistory);
router.get("/history/:id", authenticate, historyController.getHistoryItem);
router.delete("/history/:id", authenticate, historyController.deleteHistoryItem);

module.exports = router;
