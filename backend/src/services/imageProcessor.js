const fs = require("fs");
const Tesseract = require("tesseract.js");

const DEFAULT_OCR_TIMEOUT_MS = 15000;

async function defaultRecognizeWithWorker(filePath, timeoutMs = DEFAULT_OCR_TIMEOUT_MS) {
    let worker = null;
    let timer = null;
    let timedOut = false;

    try {
        const workerPromise = Tesseract.createWorker("eng", 1, {
            logger: () => {}
        });

        const timeoutPromise = new Promise((_, reject) => {
            timer = setTimeout(() => {
                timedOut = true;
                if (worker && typeof worker.terminate === "function") {
                    worker.terminate().catch(() => {});
                }
                reject(new Error("OCR timeout"));
            }, timeoutMs);
        });

        worker = await Promise.race([workerPromise, timeoutPromise]);
        if (timedOut) {
            if (worker && typeof worker.terminate === "function") {
                await worker.terminate().catch(() => {});
            }
            throw new Error("OCR timeout");
        }

        const result = await Promise.race([
            worker.recognize(filePath),
            timeoutPromise
        ]);

        return result && result.data && result.data.text ? result.data.text.trim() : "";
    } finally {
        clearTimeout(timer);
        if (worker && typeof worker.terminate === "function") {
            await worker.terminate().catch(() => {});
        }
    }
}

let activeOcrRunner = defaultRecognizeWithWorker;

function setOcrRunnerForTesting(fn) {
    activeOcrRunner = typeof fn === "function" ? fn : defaultRecognizeWithWorker;
}

function isCorruptedImageOcrError(err) {
    const msg = String(err && err.message ? err.message : "").toLowerCase();
    return /corrupt|invalid image|error attempting to read|pixread|not a jpeg|not a png|premature end|truncated/.test(msg);
}

async function processImage(filePath, originalName, mime, options = {}) {
    const warnings = [];
    const timeoutMs = options.timeoutMs !== undefined ? options.timeoutMs : DEFAULT_OCR_TIMEOUT_MS;
    const buffer = fs.readFileSync(filePath);
    const base64 = buffer.toString("base64");

    let ocrText = "";
    let ocrStatus = "empty";
    let ocrError = "";

    try {
        ocrText = await activeOcrRunner(filePath, timeoutMs);
        if (ocrText) {
            ocrStatus = "extracted";
        } else {
            ocrStatus = "empty";
            warnings.push(`No readable text detected via OCR in "${originalName}".`);
        }
    } catch (err) {
        if (isCorruptedImageOcrError(err)) {
            const corruptErr = new Error(`Unable to process image "${originalName}". The image file appears corrupted or unreadable.`);
            corruptErr.statusCode = 400;
            throw corruptErr;
        }
        ocrStatus = /timeout/i.test(err?.message || "") ? "timeout" : "failed";
        ocrError = err?.message || "OCR failed";
        warnings.push(`OCR could not complete for "${originalName}" (${ocrError}).`);
    }

    return {
        filename: originalName,
        sourceType: "image",
        mime,
        base64,
        ocrText,
        ocrStatus,
        ocrError,
        warnings
    };
}

module.exports = {
    DEFAULT_OCR_TIMEOUT_MS,
    processImage,
    setOcrRunnerForTesting
};
