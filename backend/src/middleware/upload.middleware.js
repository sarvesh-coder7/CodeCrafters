const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const env = require("../config/env");
const { ALLOWED_IMAGE_MIMES, ALLOWED_DOC_MIMES } = require("../utils/fileValidation");

let TMP_UPLOAD_DIR = process.env.VERCEL
    ? path.join(os.tmpdir(), "briefready-uploads")
    : path.resolve(__dirname, "../../uploads/tmp");

try {
    if (!fs.existsSync(TMP_UPLOAD_DIR)) {
        fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
    }
} catch (_err) {
    TMP_UPLOAD_DIR = path.join(os.tmpdir(), "briefready-uploads");
    if (!fs.existsSync(TMP_UPLOAD_DIR)) {
        fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
    }
}

const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
        cb(null, TMP_UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
        const safeExt = path.extname(path.basename(file.originalname || "")).replace(/[^a-zA-Z0-9.]/g, "").slice(0, 10);
        cb(null, `${crypto.randomUUID()}${safeExt}`);
    }
});

function fileFilter(_req, file, cb) {
    if (ALLOWED_IMAGE_MIMES.has(file.mimetype) || ALLOWED_DOC_MIMES.has(file.mimetype)) {
        return cb(null, true);
    }
    const err = new Error(`Unsupported file type: ${file.originalname}`);
    err.statusCode = 400;
    return cb(err);
}

const upload = multer({
    storage,
    fileFilter,
    limits: {
        fileSize: env.upload.maxFileSizeBytes,
        files: env.upload.maxFiles
    }
});

function cleanupUploadedFiles(files) {
    if (!Array.isArray(files)) return;
    for (const file of files) {
        if (file && file.path && fs.existsSync(file.path)) {
            try {
                fs.unlinkSync(file.path);
            } catch (_err) {
                // Ignore cleanup errors
            }
        }
    }
}

module.exports = {
    upload,
    cleanupUploadedFiles
};
