const fs = require("fs");
const path = require("path");

const ALLOWED_IMAGE_MIMES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp"
]);

const ALLOWED_DOC_MIMES = new Set([
    "application/pdf",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain"
]);

const ALLOWED_EXTENSIONS = new Set([
    ".jpg",
    ".jpeg",
    ".png",
    ".webp",
    ".pdf",
    ".docx",
    ".txt"
]);

const EXPECTED_EXTENSIONS_BY_FORMAT = {
    jpeg: new Set([".jpg", ".jpeg"]),
    png: new Set([".png"]),
    webp: new Set([".webp"]),
    pdf: new Set([".pdf"]),
    docx: new Set([".docx"]),
    txt: new Set([".txt"])
};

const EXPECTED_MIMES_BY_FORMAT = {
    jpeg: new Set(["image/jpeg"]),
    png: new Set(["image/png"]),
    webp: new Set(["image/webp"]),
    pdf: new Set(["application/pdf"]),
    docx: new Set(["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/zip"]),
    txt: new Set(["text/plain"])
};

const LEGACY_DOC_MESSAGE = "Legacy .doc files are not supported for reliable text extraction. Please convert the file to .docx or .pdf and upload again.";
const UNSUPPORTED_GIF_MESSAGE = "GIF images are not supported reliably by AI vision or OCR extraction. Please convert the image to PNG, JPG, or WEBP and upload again.";

function sanitizeFilename(originalName) {
    const base = path.basename(String(originalName || "attachment"))
        .replace(/[\x00-\x1f\x7f]/g, "")
        .replace(/\.\./g, "")
        .trim();
    return (base || "attachment").slice(0, 120);
}

function hasMatchingExtension(originalName, format) {
    const ext = path.extname(String(originalName || "")).toLowerCase();
    if (!ext) return true;
    const allowedExts = EXPECTED_EXTENSIONS_BY_FORMAT[format];
    return allowedExts ? allowedExts.has(ext) : false;
}

function hasCompatibleMime(mimetype, format) {
    const clean = String(mimetype || "").trim().toLowerCase().split(";")[0];
    if (!clean || clean === "application/octet-stream") {
        return true;
    }
    const allowed = EXPECTED_MIMES_BY_FORMAT[format];
    return allowed ? allowed.has(clean) : false;
}

function isLegacyDocFile(mimetype, originalName, buffer) {
    const ext = path.extname(String(originalName || "")).toLowerCase();
    if (ext === ".doc" || String(mimetype || "").toLowerCase() === "application/msword") {
        return true;
    }
    if (
        buffer &&
        buffer.length >= 8 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0
    ) {
        return true;
    }
    return false;
}

function isGifFile(mimetype, originalName, buffer) {
    const ext = path.extname(String(originalName || "")).toLowerCase();
    if (ext === ".gif" || String(mimetype || "").toLowerCase() === "image/gif") {
        return true;
    }
    if (buffer && buffer.length >= 6) {
        const header6 = buffer.subarray(0, 6).toString("ascii");
        if (header6 === "GIF87a" || header6 === "GIF89a") {
            return true;
        }
    }
    return false;
}

function validateImageStructure(buffer, format) {
    if (!buffer || buffer.length < 14) {
        return { valid: false, reason: `Corrupted or truncated ${format.toUpperCase()} image file.` };
    }

    if (format === "png") {
        if (buffer.length < 33 || buffer.subarray(12, 16).toString("ascii") !== "IHDR") {
            return { valid: false, reason: "Corrupted or invalid PNG image structure." };
        }
        return { valid: true };
    }

    if (format === "jpeg") {
        if (buffer.length < 24 || buffer[3] < 0xc0) {
            return { valid: false, reason: "Corrupted or invalid JPEG image structure." };
        }
        return { valid: true };
    }

    if (format === "webp") {
        if (buffer.length < 20 || buffer.subarray(12, 15).toString("ascii") !== "VP8") {
            return { valid: false, reason: "Corrupted or invalid WEBP image structure." };
        }
        return { valid: true };
    }

    return { valid: true };
}

function hasUtf16Bom(buffer) {
    if (!buffer || buffer.length < 2) return false;
    const isLe = buffer[0] === 0xff && buffer[1] === 0xfe;
    const isBe = buffer[0] === 0xfe && buffer[1] === 0xff;
    return isLe || isBe;
}

function isLikelyDocxContainer(buffer) {
    if (!buffer || buffer.length < 30) return false;
    const textSlice = buffer.toString("latin1");
    return textSlice.includes("[Content_Types].xml") || textSlice.includes("word/");
}

function verifyDeclaredType(originalName, mimetype, format, label) {
    if (!hasMatchingExtension(originalName, format)) {
        return { valid: false, reason: `File extension does not match ${label} content.` };
    }
    if (!hasCompatibleMime(mimetype, format)) {
        return { valid: false, reason: `File MIME type does not match ${label} content.` };
    }
    return { valid: true };
}

function detectFileSignature(buffer, mimetype, originalName) {
    if (!buffer || buffer.length === 0) {
        return { valid: false, reason: "File is empty." };
    }

    if (isLegacyDocFile(mimetype, originalName, buffer)) {
        return { valid: false, reason: LEGACY_DOC_MESSAGE };
    }

    if (isGifFile(mimetype, originalName, buffer)) {
        return { valid: false, reason: UNSUPPORTED_GIF_MESSAGE };
    }

    // JPEG: FF D8 FF
    if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        const decl = verifyDeclaredType(originalName, mimetype, "jpeg", "JPEG");
        if (!decl.valid) return decl;
        const struct = validateImageStructure(buffer, "jpeg");
        if (!struct.valid) return struct;
        return { valid: true, kind: "image", format: "jpeg", mime: "image/jpeg" };
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
    ) {
        const decl = verifyDeclaredType(originalName, mimetype, "png", "PNG");
        if (!decl.valid) return decl;
        const struct = validateImageStructure(buffer, "png");
        if (!struct.valid) return struct;
        return { valid: true, kind: "image", format: "png", mime: "image/png" };
    }

    // WEBP: RIFF....WEBP
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        const decl = verifyDeclaredType(originalName, mimetype, "webp", "WEBP");
        if (!decl.valid) return decl;
        const struct = validateImageStructure(buffer, "webp");
        if (!struct.valid) return struct;
        return { valid: true, kind: "image", format: "webp", mime: "image/webp" };
    }

    // PDF: %PDF-
    if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
        const decl = verifyDeclaredType(originalName, mimetype, "pdf", "PDF");
        if (!decl.valid) return decl;
        return { valid: true, kind: "document", format: "pdf", mime: "application/pdf" };
    }

    // DOCX: PK\x03\x04 (ZIP container with OOXML entries)
    if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
        const ext = path.extname(originalName || "").toLowerCase();
        if (ext === ".docx" || (!ext && hasCompatibleMime(mimetype, "docx"))) {
            if (!isLikelyDocxContainer(buffer)) {
                return { valid: false, reason: "Corrupted or invalid DOCX archive structure." };
            }
            return {
                valid: true,
                kind: "document",
                format: "docx",
                mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            };
        }
    }

    // TXT: plain text (UTF-8 / ASCII or UTF-16 with BOM)
    const ext = path.extname(originalName || "").toLowerCase();
    if (ext === ".txt" || (!ext && String(mimetype || "").toLowerCase().startsWith("text/plain"))) {
        const decl = verifyDeclaredType(originalName, mimetype, "txt", "plain text");
        if (!decl.valid) return decl;
        const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
        const hasNullByte = sample.includes(0x00);
        if (!hasNullByte || hasUtf16Bom(sample)) {
            return { valid: true, kind: "document", format: "txt", mime: "text/plain" };
        }
    }

    return { valid: false, reason: "Unsupported, disguised, or unrecognized file content." };
}

function validateUploadedFile(filePath, mimetype, originalName) {
    const fd = fs.openSync(filePath, "r");
    try {
        // Read up to 64 KB so DOCX ZIP central/local entries are inspectable alongside file signatures
        const buffer = Buffer.alloc(65536);
        const bytesRead = fs.readSync(fd, buffer, 0, 65536, 0);
        return detectFileSignature(buffer.subarray(0, bytesRead), mimetype, originalName);
    } finally {
        fs.closeSync(fd);
    }
}

module.exports = {
    ALLOWED_IMAGE_MIMES,
    ALLOWED_DOC_MIMES,
    ALLOWED_EXTENSIONS,
    LEGACY_DOC_MESSAGE,
    UNSUPPORTED_GIF_MESSAGE,
    sanitizeFilename,
    validateUploadedFile
};
