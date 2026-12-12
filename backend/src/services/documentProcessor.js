const fs = require("fs");
const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");
const { LEGACY_DOC_MESSAGE, UNSUPPORTED_GIF_MESSAGE } = require("../utils/fileValidation");

let activeScannedPdfOcrRunner = null;

function setScannedPdfOcrRunnerForTesting(fn) {
    activeScannedPdfOcrRunner = typeof fn === "function" ? fn : null;
}

function createDocumentError(message, statusCode = 400) {
    const err = new Error(message);
    err.statusCode = statusCode;
    return err;
}

function decodeTextBuffer(buffer) {
    if (!buffer || buffer.length === 0) return "";

    // UTF-16 LE BOM (FF FE)
    if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
        return new TextDecoder("utf-16le").decode(buffer.subarray(2)).replace(/\0/g, "");
    }

    // UTF-16 BE BOM (FE FF)
    if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
        return new TextDecoder("utf-16be").decode(buffer.subarray(2)).replace(/\0/g, "");
    }

    // UTF-8 BOM (EF BB BF) or standard UTF-8
    const startOffset = (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) ? 3 : 0;
    const slice = buffer.subarray(startOffset);
    if (slice.includes(0x00)) {
        throw createDocumentError("Text file appears to contain binary NUL data rather than readable text.", 400);
    }

    return slice.toString("utf8");
}

async function processDocument(filePath, originalName, format) {
    const warnings = [];

    if (format === "doc") {
        throw createDocumentError(`Rejected "${originalName}": ${LEGACY_DOC_MESSAGE}`, 400);
    }

    if (format === "gif") {
        throw createDocumentError(`Rejected "${originalName}": ${UNSUPPORTED_GIF_MESSAGE}`, 400);
    }

    if (format === "txt") {
        let rawBuffer;
        try {
            rawBuffer = fs.readFileSync(filePath);
        } catch (_err) {
            throw createDocumentError(`Unable to read text file "${originalName}".`, 400);
        }

        const text = decodeTextBuffer(rawBuffer).trim();
        if (!text) {
            warnings.push(`Text file "${originalName}" is empty or whitespace-only and contains no readable requirements.`);
        }
        return {
            filename: originalName,
            sourceType: "document",
            format: "txt",
            text,
            pages: 1,
            extracted: text.length > 0,
            warnings
        };
    }

    if (format === "docx") {
        try {
            const result = await mammoth.extractRawText({ path: filePath });
            const text = (result.value || "").trim();
            if (!text) {
                warnings.push(`DOCX file "${originalName}" contains no extractable text.`);
            }
            return {
                filename: originalName,
                sourceType: "document",
                format: "docx",
                text,
                pages: null,
                extracted: text.length > 0,
                warnings
            };
        } catch (_err) {
            throw createDocumentError(
                `Unable to process DOCX file "${originalName}". The file appears corrupted or malformed.`,
                400
            );
        }
    }

    if (format === "pdf") {
        try {
            const dataBuffer = fs.readFileSync(filePath);
            const pageTexts = [];
            let pageIndex = 0;

            const data = await pdfParse(dataBuffer, {
                pagerender: async (pageData) => {
                    pageIndex += 1;
                    const textContent = await pageData.getTextContent({
                        normalizeWhitespace: false,
                        disableCombineTextItems: false
                    });
                    let lastY;
                    let pageText = "";
                    for (const item of textContent.items) {
                        if (lastY == item.transform[5] || !lastY) {
                            pageText += item.str;
                        } else {
                            pageText += `\n${item.str}`;
                        }
                        lastY = item.transform[5];
                    }
                    const cleaned = pageText.trim();
                    pageTexts.push({ pageNumber: pageIndex, text: cleaned });
                    return cleaned;
                }
            });

            const text = (data.text || "").trim();
            const pages = data.numpages || pageTexts.length || null;

            if (!text || text.length < 25) {
                if (typeof activeScannedPdfOcrRunner === "function") {
                    const ocrPages = await activeScannedPdfOcrRunner(filePath, originalName, pages).catch(() => null);
                    const validOcrPages = Array.isArray(ocrPages)
                        ? ocrPages.filter((p) => p && p.text && String(p.text).trim().length > 0)
                        : [];
                    if (validOcrPages.length > 0) {
                        const ocrCombined = validOcrPages.map((p) => String(p.text).trim()).join("\n\n");
                        warnings.push(
                            `PDF "${originalName}" appeared scanned; text was recovered via OCR and should be reviewed carefully.`
                        );
                        return {
                            filename: originalName,
                            sourceType: "document",
                            format: "pdf",
                            text: ocrCombined,
                            pages: pages || validOcrPages.length,
                            pageTexts: validOcrPages.map((p, idx) => ({
                                pageNumber: p.pageNumber || idx + 1,
                                text: String(p.text).trim()
                            })),
                            extracted: true,
                            scannedOrEmpty: false,
                            ocrRecovered: true,
                            warnings
                        };
                    }
                }

                warnings.push(
                    `PDF "${originalName}" (${pages || "unknown"} pages) contains little or no extractable text (likely scanned or image-based). No text was extracted from this document; upload clear PNG/JPG/WEBP page screenshots or a text-based PDF/DOCX.`
                );
                return {
                    filename: originalName,
                    sourceType: "document",
                    format: "pdf",
                    text: "",
                    pages,
                    pageTexts: [],
                    extracted: false,
                    scannedOrEmpty: true,
                    warnings
                };
            }

            return {
                filename: originalName,
                sourceType: "document",
                format: "pdf",
                text,
                pages,
                pageTexts: pageTexts.filter((p) => p.text.length > 0),
                extracted: true,
                scannedOrEmpty: false,
                warnings
            };
        } catch (_err) {
            throw createDocumentError(
                `Unable to process PDF file "${originalName}". The file appears corrupted or malformed.`,
                400
            );
        }
    }

    throw createDocumentError(`Unsupported document format: ${format}`, 400);
}

module.exports = {
    processDocument,
    decodeTextBuffer,
    setScannedPdfOcrRunnerForTesting
};
