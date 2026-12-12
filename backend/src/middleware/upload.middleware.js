const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const env = require("../config/env");
const {
    ALLOWED_IMAGE_MIMES,
    ALLOWED_DOC_MIMES,
    ALLOWED_EXTENSIONS,
    LEGACY_DOC_MESSAGE,
    UNSUPPORTED_GIF_MESSAGE
} = require("../utils/fileValidation");

const DEFAULT_STALE_TMP_AGE_MS = 30 * 60 * 1000;

let TMP_UPLOAD_DIR = process.env.TMP_UPLOAD_DIR
    ? path.resolve(process.env.TMP_UPLOAD_DIR)
    : (process.env.VERCEL
        ? path.join(os.tmpdir(), "briefready-uploads")
        : path.resolve(__dirname, "../../uploads/tmp"));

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
    filename: (_req, _file, cb) => {
        // Always assign a random server-side filename; never trust client extensions or names on disk
        cb(null, `${crypto.randomUUID()}.tmp`);
    }
});

function fileFilter(_req, file, cb) {
    const ext = path.extname(String(file.originalname || "")).toLowerCase();
    const mime = String(file.mimetype || "").trim().toLowerCase().split(";")[0];

    if (ext === ".doc" || mime === "application/msword") {
        const err = new Error(LEGACY_DOC_MESSAGE);
        err.statusCode = 400;
        return cb(err);
    }

    if (ext === ".gif" || mime === "image/gif") {
        const err = new Error(UNSUPPORTED_GIF_MESSAGE);
        err.statusCode = 400;
        return cb(err);
    }

    const isKnownMime = ALLOWED_IMAGE_MIMES.has(mime) || ALLOWED_DOC_MIMES.has(mime);
    const isGenericMimeWithAllowedExt = (!mime || mime === "application/octet-stream") && ALLOWED_EXTENSIONS.has(ext);

    if (isKnownMime || isGenericMimeWithAllowedExt) {
        return cb(null, true);
    }

    const err = new Error(`Unsupported file type: ${path.basename(file.originalname || "file")}`);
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

function cleanupStaleTempFiles(maxAgeMs = DEFAULT_STALE_TMP_AGE_MS) {
    let removed = 0;
    try {
        if (!fs.existsSync(TMP_UPLOAD_DIR)) return 0;
        const cutoff = Date.now() - Math.max(0, Number(maxAgeMs) || 0);
        const entries = fs.readdirSync(TMP_UPLOAD_DIR);
        for (const name of entries) {
            const fullPath = path.join(TMP_UPLOAD_DIR, name);
            try {
                const stat = fs.statSync(fullPath);
                if (stat.isFile() && stat.mtimeMs <= cutoff) {
                    fs.unlinkSync(fullPath);
                    removed += 1;
                }
            } catch (_err) {
                // Skip locked or removed file
            }
        }
    } catch (_err) {
        // Ignore sweep error
    }
    return removed;
}

if (env.nodeEnv !== "test") {
    setTimeout(() => {
        cleanupStaleTempFiles();
    }, 1000).unref?.();
}

function handleUploadArray(fieldName = "files", maxCount = env.upload.maxFiles) {
    const middleware = upload.array(fieldName, maxCount);
    return (req, res, next) => {
        // Periodic sweep for abandoned uploads and post-response safety cleanup
        cleanupStaleTempFiles();
        res.once("close", () => cleanupUploadedFiles(req.files));

        middleware(req, res, (err) => {
            if (err) {
                cleanupUploadedFiles(req.files);
                if (err.file) {
                    cleanupUploadedFiles([err.file]);
                }
                return next(err);
            }
            return next();
        });
    };
}

module.exports = {
    TMP_UPLOAD_DIR,
    DEFAULT_STALE_TMP_AGE_MS,
    upload,
    handleUploadArray,
    cleanupUploadedFiles,
    cleanupStaleTempFiles
};
