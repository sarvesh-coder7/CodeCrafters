const fs = require("fs");
const Tesseract = require("tesseract.js");

async function extractOcrText(filePath, timeoutMs = 15000) {
    let timer;
    try {
        const ocrPromise = Tesseract.recognize(filePath, "eng", {
            logger: () => {}
        }).then(result => (result && result.data && result.data.text ? result.data.text.trim() : ""));

        const timeoutPromise = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("OCR timeout")), timeoutMs);
        });

        return await Promise.race([ocrPromise, timeoutPromise]);
    } finally {
        clearTimeout(timer);
    }
}

async function processImage(filePath, originalName, mime) {
    const warnings = [];
    const buffer = fs.readFileSync(filePath);
    const base64 = buffer.toString("base64");

    let ocrText = "";
    try {
        ocrText = await extractOcrText(filePath);
        if (!ocrText) {
            warnings.push(`No readable text detected via OCR in "${originalName}". Relying on AI vision analysis.`);
        }
    } catch (err) {
        warnings.push(`OCR could not complete for "${originalName}" (${err.message}). Relying on AI vision analysis.`);
    }

    return {
        filename: originalName,
        sourceType: "image",
        mime,
        base64,
        ocrText,
        warnings
    };
}

module.exports = {
    processImage
};
