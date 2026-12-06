const express = require("express");
const env = require("../config/env");
const { authenticate } = require("../middleware/auth.middleware");
const { upload } = require("../middleware/upload.middleware");
const analyzerController = require("../controllers/analyzer.controller");

const router = express.Router();

router.post("/analyze", authenticate, upload.array("files", env.upload.maxFiles), analyzerController.analyze);

module.exports = router;
