const multer = require("multer");
const env = require("../config/env");
const logger = require("../utils/logger");
const { cleanupUploadedFiles } = require("./upload.middleware");

function notFoundHandler(req, res) {
    res.status(404).json({
        success: false,
        error: "Endpoint not found."
    });
}

function errorHandler(err, req, res, _next) {
    if (req && Array.isArray(req.files) && req.files.length > 0) {
        cleanupUploadedFiles(req.files);
    }

    if (res.headersSent) {
        return;
    }

    if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
            return res.status(400).json({
                success: false,
                code: "FILE_TOO_LARGE",
                error: "File exceeds the 10 MB maximum size limit."
            });
        }
        if (err.code === "LIMIT_FILE_COUNT") {
            return res.status(400).json({
                success: false,
                code: "TOO_MANY_FILES",
                error: `Too many files. Maximum ${env.upload.maxFiles} files allowed.`
            });
        }
        return res.status(400).json({
            success: false,
            code: "INVALID_UPLOAD",
            error: "Invalid file upload request."
        });
    }

    if (err && (err.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400))) {
        return res.status(400).json({
            success: false,
            code: "MALFORMED_JSON",
            error: "Malformed JSON request payload."
        });
    }

    if (err && err.statusCode) {
        if (req?.telemetry && err.code) req.telemetry.errorCode = String(err.code);
        return res.status(err.statusCode).json({
            success: false,
            ...(req?.requestId ? { requestId: req.requestId } : {}),
            ...(err.code ? { code: String(err.code) } : {}),
            error: logger.redactString(err.message || "Request could not be completed.")
        });
    }

    if (req?.telemetry) req.telemetry.errorCode = "INTERNAL_ERROR";
    logger.error("[Server Error]", {
        ...(req?.requestId ? { requestId: req.requestId } : {}),
        message: err && err.message ? err.message : "Unexpected error"
    });

    res.status(500).json({
        success: false,
        ...(req?.requestId ? { requestId: req.requestId } : {}),
        code: "INTERNAL_ERROR",
        error: "An internal server error occurred. Please try again later."
    });
}

module.exports = {
    notFoundHandler,
    errorHandler
};
