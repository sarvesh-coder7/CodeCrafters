const fs = require("fs");
const pdfParse = require("pdf-parse");
const mammoth = require("mammoth");

async function processDocument(filePath, originalName, format) {
    const warnings = [];

    if (format === "doc") {
        return {
            filename: originalName,
            sourceType: "document",
            format: "doc",
            text: "",
            pages: null,
            unsupported: true,
            warnings: [
                `Legacy .doc file "${originalName}" is not supported for automated text extraction. Please convert it to .docx or .pdf.`
            ]
        };
    }

    if (format === "txt") {
        const text = fs.readFileSync(filePath, "utf8").trim();
        if (!text) {
            warnings.push(`Text file "${originalName}" is empty.`);
        }
        return {
            filename: originalName,
            sourceType: "document",
            format: "txt",
            text,
            pages: 1,
            unsupported: false,
            warnings
        };
    }

    if (format === "docx") {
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
            unsupported: false,
            warnings
        };
    }

    if (format === "pdf") {
        const dataBuffer = fs.readFileSync(filePath);
        const data = await pdfParse(dataBuffer);
        const text = (data.text || "").trim();
        const pages = data.numpages || null;

        if (!text || text.length < 25) {
            warnings.push(
                `PDF "${originalName}" (${pages || "unknown"} pages) appears to be scanned or image-based with little extractable text. Consider uploading screenshots of key pages for visual/OCR analysis.`
            );
        }

        return {
            filename: originalName,
            sourceType: "document",
            format: "pdf",
            text,
            pages,
            unsupported: false,
            warnings
        };
    }

    throw new Error(`Unsupported document format: ${format}`);
}

module.exports = {
    processDocument
};
