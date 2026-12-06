const fs = require("fs");
const path = require("path");

const ALLOWED_IMAGE_MIMES = new Set([
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/gif"
]);

const ALLOWED_DOC_MIMES = new Set([
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "text/plain"
]);

function detectFileSignature(buffer, mimetype, originalName) {
    if (!buffer || buffer.length === 0) {
        return { valid: false, reason: "File is empty." };
    }

    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
        return { valid: true, kind: "image", format: "jpeg", mime: "image/jpeg" };
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
        buffer.length >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47
    ) {
        return { valid: true, kind: "image", format: "png", mime: "image/png" };
    }

    // GIF: GIF87a or GIF89a
    const header6 = buffer.subarray(0, 6).toString("ascii");
    if (header6 === "GIF87a" || header6 === "GIF89a") {
        return { valid: true, kind: "image", format: "gif", mime: "image/gif" };
    }

    // WEBP: RIFF....WEBP
    if (
        buffer.length >= 12 &&
        buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
        buffer.subarray(8, 12).toString("ascii") === "WEBP"
    ) {
        return { valid: true, kind: "image", format: "webp", mime: "image/webp" };
    }

    // PDF: %PDF-
    if (buffer.subarray(0, 5).toString("ascii") === "%PDF-") {
        return { valid: true, kind: "document", format: "pdf", mime: "application/pdf" };
    }

    // DOCX: PK\x03\x04 (ZIP container)
    if (buffer[0] === 0x50 && buffer[1] === 0x4b && buffer[2] === 0x03 && buffer[3] === 0x04) {
        const ext = path.extname(originalName || "").toLowerCase();
        if (ext === ".docx" || mimetype === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
            return {
                valid: true,
                kind: "document",
                format: "docx",
                mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            };
        }
    }

    // Legacy DOC: D0 CF 11 E0 A1 B1 1A E1
    if (
        buffer.length >= 8 &&
        buffer[0] === 0xd0 &&
        buffer[1] === 0xcf &&
        buffer[2] === 0x11 &&
        buffer[3] === 0xe0
    ) {
        return { valid: true, kind: "document", format: "doc", mime: "application/msword" };
    }

    // TXT: check that there are no null bytes in the first 4KB and mime/ext is text/plain
    const ext = path.extname(originalName || "").toLowerCase();
    if (mimetype === "text/plain" || ext === ".txt") {
        const sample = buffer.subarray(0, Math.min(buffer.length, 4096));
        const hasNullByte = sample.includes(0x00);
        if (!hasNullByte) {
            return { valid: true, kind: "document", format: "txt", mime: "text/plain" };
        }
    }

    return { valid: false, reason: "Unsupported or unrecognized file content." };
}

function validateUploadedFile(filePath, mimetype, originalName) {
    const fd = fs.openSync(filePath, "r");
    try {
        const buffer = Buffer.alloc(4096);
        const bytesRead = fs.readSync(fd, buffer, 0, 4096, 0);
        return detectFileSignature(buffer.subarray(0, bytesRead), mimetype, originalName);
    } finally {
        fs.closeSync(fd);
    }
}

module.exports = {
    ALLOWED_IMAGE_MIMES,
    ALLOWED_DOC_MIMES,
    validateUploadedFile
};
