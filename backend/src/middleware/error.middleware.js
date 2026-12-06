const multer = require("multer");
const env = require("../config/env");

function notFoundHandler(req, res) {
    res.status(404).json({
        success: false,
        error: "Endpoint not found."
    });
}

function errorHandler(err, req, res, _next) {
    if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
            return res.status(400).json({
                success: false,
                error: "File exceeds the 10 MB maximum size limit."
            });
        }
        if (err.code === "LIMIT_FILE_COUNT") {
            return res.status(400).json({
                success: false,
                error: `Too many files. Maximum ${env.upload.maxFiles} files allowed.`
            });
        }
        return res.status(400).json({
            success: false,
            error: `Upload error: ${err.message}`
        });
    }

    if (err && err.statusCode) {
        return res.status(err.statusCode).json({
            success: false,
            error: err.message
        });
    }

    console.error("[Server Error]", err && err.message ? err.message : err);

    res.status(500).json({
        success: false,
        error: "An internal server error occurred. Please try again later."
    });
}

module.exports = {
    notFoundHandler,
    errorHandler
};
