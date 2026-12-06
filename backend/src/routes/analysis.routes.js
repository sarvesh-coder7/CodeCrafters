const express = require("express");
const rateLimit = require("express-rate-limit");
const env = require("../config/env");
const { authenticate } = require("../middleware/auth.middleware");
const { upload } = require("../middleware/upload.middleware");
const analysisController = require("../controllers/analysis.controller");

const router = express.Router();

const analyseLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: "Too many analysis requests. Please wait a moment and try again."
    }
});

router.post(
    "/analyse",
    authenticate,
    analyseLimiter,
    upload.array("files", env.upload.maxFiles),
    analysisController.analyse
);

module.exports = router;
