const express = require("express");
const env = require("../config/env");
const { authenticate } = require("../middleware/auth.middleware");
const { analyseLimiter } = require("../middleware/rateLimiters");
const { handleUploadArray } = require("../middleware/upload.middleware");
const analysisController = require("../controllers/analysis.controller");

function createAnalysisRouter(routePath = "/analyse") {
    const router = express.Router();
    router.post(
        routePath,
        authenticate,
        analyseLimiter,
        handleUploadArray("files", env.upload.maxFiles),
        analysisController.analyse
    );
    return router;
}

const router = createAnalysisRouter("/analyse");
router.createAnalysisRouter = createAnalysisRouter;

module.exports = router;
