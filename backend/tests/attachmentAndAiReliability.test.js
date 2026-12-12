const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-reliability.db");

const db = require("../src/config/database");
const app = require("../src/app");
const supabaseConfig = require("../src/config/supabase");
const chatService = require("../src/services/chatService");
const groqProvider = require("../src/ai/providers/groqProvider");
const geminiProvider = require("../src/ai/providers/geminiProvider");
const grokProvider = require("../src/ai/providers/grokProvider");
const { generateWithFallback, getAiHealth } = require("../src/ai/providerManager");
const { analyzeRequirements } = require("../src/services/requirementAnalyzer");
const { processDocument } = require("../src/services/documentProcessor");
const imageProcessor = require("../src/services/imageProcessor");
const { validateUploadedFile } = require("../src/utils/fileValidation");
const { TMP_UPLOAD_DIR, cleanupStaleTempFiles } = require("../src/middleware/upload.middleware");

let server;
let baseUrl;

const origGetUser = supabaseConfig.supabase.auth.getUser;
const origSaveExchange = chatService.saveChatExchange;
const origGroqCfg = groqProvider.isConfigured;
const origGroqGen = groqProvider.generate;
const origGeminiCfg = geminiProvider.isConfigured;

function countTmpFiles() {
    if (!fs.existsSync(TMP_UPLOAD_DIR)) return 0;
    return fs.readdirSync(TMP_UPLOAD_DIR).length;
}

function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
        crc ^= buf[i];
        for (let b = 0; b < 8; b += 1) {
            crc = (crc & 1) ? ((crc >>> 1) ^ 0xedb88320) : (crc >>> 1);
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function buildMinimalZipBuffer(entries) {
    const localChunks = [];
    const centralChunks = [];
    let offset = 0;

    for (const { name, content } of entries) {
        const nameBuf = Buffer.from(name, "utf8");
        const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
        const compBuf = zlib.deflateRawSync(dataBuf);
        const crc = crc32(dataBuf);

        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0, 6);
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(0, 10);
        local.writeUInt16LE(0, 12);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(compBuf.length, 18);
        local.writeUInt32LE(dataBuf.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        localChunks.push(local, nameBuf, compBuf);

        const central = Buffer.alloc(46);
        central.writeUInt32LE(0x02014b50, 0);
        central.writeUInt16LE(20, 4);
        central.writeUInt16LE(20, 6);
        central.writeUInt16LE(0, 8);
        central.writeUInt16LE(8, 10);
        central.writeUInt16LE(0, 12);
        central.writeUInt16LE(0, 14);
        central.writeUInt32LE(crc, 16);
        central.writeUInt32LE(compBuf.length, 20);
        central.writeUInt32LE(dataBuf.length, 24);
        central.writeUInt16LE(nameBuf.length, 28);
        central.writeUInt16LE(0, 30);
        central.writeUInt16LE(0, 32);
        central.writeUInt16LE(0, 34);
        central.writeUInt16LE(0, 36);
        central.writeUInt32LE(0, 38);
        central.writeUInt32LE(offset, 42);
        centralChunks.push(central, nameBuf);

        offset += local.length + nameBuf.length + compBuf.length;
    }

    const centralDir = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDir.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localChunks, centralDir, eocd]);
}

function makeRealDocxBuffer(text) {
    return buildMinimalZipBuffer([
        {
            name: "[Content_Types].xml",
            content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`
        },
        {
            name: "_rels/.rels",
            content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`
        },
        {
            name: "word/document.xml",
            content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`
        }
    ]);
}

function makeRealPdfBuffer(pages) {
    const objs = [];
    const pageObjNums = [];
    const contentObjNums = [];
    let nextObj = 3;
    const fontObjNum = 3 + pages.length * 2;

    for (let i = 0; i < pages.length; i += 1) {
        pageObjNums.push(nextObj++);
        contentObjNums.push(nextObj++);
    }

    objs[1] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;
    objs[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} >>\nendobj\n`;

    for (let i = 0; i < pages.length; i += 1) {
        const escaped = pages[i].replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
        const stream = `BT\n/F1 12 Tf\n72 720 Td\n(${escaped}) Tj\nET`;
        objs[pageObjNums[i]] = `${pageObjNums[i]} 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 ${fontObjNum} 0 R >> >> /MediaBox [0 0 612 792] /Contents ${contentObjNums[i]} 0 R >>\nendobj\n`;
        objs[contentObjNums[i]] = `${contentObjNums[i]} 0 obj\n<< /Length ${Buffer.byteLength(stream, "utf8")} >>\nstream\n${stream}\nendstream\nendobj\n`;
    }
    objs[fontObjNum] = `${fontObjNum} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`;

    let pdf = "%PDF-1.4\n";
    const offsets = [0];
    for (let id = 1; id <= fontObjNum; id += 1) {
        offsets[id] = Buffer.byteLength(pdf, "utf8");
        pdf += objs[id];
    }
    const xrefOffset = Buffer.byteLength(pdf, "utf8");
    pdf += `xref\n0 ${fontObjNum + 1}\n0000000000 65535 f \n`;
    for (let id = 1; id <= fontObjNum; id += 1) {
        pdf += `${String(offsets[id]).padStart(10, "0")} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${fontObjNum + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    return Buffer.from(pdf, "utf8");
}

function makeValidPngBuffer() {
    // Minimal 1x1 PNG header + IHDR chunk (33+ bytes)
    return Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
        0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
        0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
        0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
        0xde, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
        0x44, 0xae, 0x42, 0x60, 0x82
    ]);
}

test.before(async () => {
    supabaseConfig.supabase.auth.getUser = async (tok) => {
        if (tok === "tok-rel") {
            return { data: { user: { id: "u-rel", email: "rel@example.com", user_metadata: { full_name: "Rel Tester" } } }, error: null };
        }
        return { data: { user: null }, error: { message: "Invalid" } };
    };
    chatService.saveChatExchange = async ({ titleSeed }) => ({
        conversation: { id: "33333333-3333-4333-8333-000000000001", title: titleSeed || "Test" },
        messages: []
    });

    geminiProvider.isConfigured = () => false;

    server = http.createServer(app);
    await new Promise((r) => server.listen(0, r));
    baseUrl = `http://localhost:${server.address().port}`;
});

test.after(async () => {
    supabaseConfig.supabase.auth.getUser = origGetUser;
    chatService.saveChatExchange = origSaveExchange;
    groqProvider.isConfigured = origGroqCfg;
    groqProvider.generate = origGroqGen;
    geminiProvider.isConfigured = origGeminiCfg;
    imageProcessor.setOcrRunnerForTesting(null);

    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
    try { db.close(); } catch (_err) {}
    for (const suffix of ["", "-shm", "-wal"]) {
        const file = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(file)) {
            try { fs.unlinkSync(file); } catch (_err) {}
        }
    }
});

test("Part 1: Legacy .doc rejected with clear conversion guidance; scanned/empty PDF flagged honestly", async () => {
    const tmpDoc = path.resolve(__dirname, "tmp-legacy.doc");
    fs.writeFileSync(tmpDoc, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00, 0x00]));
    try {
        const check = validateUploadedFile(tmpDoc, "application/msword", "legacy.doc");
        assert.equal(check.valid, false);
        assert.match(check.reason, /\.docx or \.pdf/i);

        await assert.rejects(
            () => processDocument(tmpDoc, "legacy.doc", "doc"),
            (err) => err.statusCode === 400 && /\.docx or \.pdf/i.test(err.message)
        );
    } finally {
        if (fs.existsSync(tmpDoc)) fs.unlinkSync(tmpDoc);
    }

    // Uploading .doc via HTTP returns 400 with conversion instruction
    const formDoc = new FormData();
    formDoc.append("conversation", "Check doc");
    formDoc.append("files", new Blob([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])], { type: "application/msword" }), "brief.doc");
    const resDoc = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: formDoc
    });
    assert.equal(resDoc.status, 400);
    const jsonDoc = await resDoc.json();
    assert.match(jsonDoc.error, /\.docx or \.pdf/i);

    // Scanned PDF with no extractable text alone -> 400 honest rejection (never pretends it was analyzed)
    await assert.rejects(
        () => analyzeRequirements({
            conversation: "",
            documents: [{
                filename: "scanned.pdf",
                sourceType: "document",
                format: "pdf",
                text: "",
                pages: 2,
                extracted: false,
                scannedOrEmpty: true,
                warnings: ['PDF "scanned.pdf" (2 pages) contains little or no extractable text (likely scanned or image-based).']
            }]
        }),
        (err) => err.statusCode === 400 && /scanned\.pdf/i.test(err.message) && /little or no extractable text/i.test(err.message)
    );

    // Scanned PDF alongside conversation discloses limitation honestly
    const mockTextProvider = {
        name: "groq",
        isConfigured: () => true,
        supportsVision: () => false,
        generate: async () => JSON.stringify({
            projectTitle: "Portfolio",
            brief: { overview: "Build a portfolio.", objective: "Showcase work." },
            confirmed: [{ text: "Build a portfolio", quote: "Build a portfolio." }]
        })
    };
    const resScannedWithText = await analyzeRequirements(
        {
            conversation: "Build a portfolio.",
            documents: [{
                filename: "scanned.pdf",
                text: "",
                pages: 1,
                warnings: ['PDF "scanned.pdf" (1 pages) contains little or no extractable text.']
            }]
        },
        { providers: [mockTextProvider], providerOptions: { maxRetries: 0 } }
    );
    assert.ok(resScannedWithText.analysis.limitations.some((l) => /scanned\.pdf/i.test(l)));
});

test("Part 2 & 5: Providers expose vision capability metadata and route images only to vision-capable models", async () => {
    assert.equal(groqProvider.supportsVision(), false);
    assert.equal(grokProvider.supportsVision(), false);
    assert.equal(geminiProvider.supportsVision(), true);

    const health = getAiHealth();
    assert.ok(health.providers.every((p) => typeof p.capabilities?.vision === "boolean"));

    await assert.rejects(
        () => groqProvider.generate({
            systemPrompt: "sys",
            userPrompt: "usr",
            images: [{ mime: "image/png", base64: "AAAA" }]
        }),
        /does not support image inputs|GROQ_API_KEY/i
    );

    let textOnlyCalls = 0;
    let visionCalls = 0;
    const textOnly = {
        name: "groq",
        isConfigured: () => true,
        supportsVision: () => false,
        generate: async () => {
            textOnlyCalls += 1;
            throw new Error("Should not receive raw image");
        }
    };
    const visionCapable = {
        name: "gemini",
        isConfigured: () => true,
        supportsVision: () => true,
        generate: async () => {
            visionCalls += 1;
            return JSON.stringify({
                projectTitle: "UI Screenshot Review",
                brief: { overview: "Mobile login screen.", objective: "Implement login screen." },
                confirmed: [{ text: "Email login screen", quote: "Email Login" }]
            });
        }
    };

    const res = await analyzeRequirements(
        {
            conversation: "",
            images: [{ filename: "ui.png", mime: "image/png", base64: "AAAA", ocrText: "Email Login", warnings: [] }]
        },
        { providers: [textOnly, visionCapable], providerOptions: { maxRetries: 0 } }
    );

    assert.equal(textOnlyCalls, 0);
    assert.equal(visionCalls, 1);
    assert.equal(res.providerUsed, "gemini");
    assert.equal(res.analysisMode, "vision");
});

test("Part 2 & 5: OCR fallback discloses OCR-only limitation; fails cleanly when vision fails and OCR is empty", async () => {
    const failingVision = {
        name: "gemini",
        isConfigured: () => true,
        supportsVision: () => true,
        generate: async () => {
            throw new Error("Gemini API HTTP 401");
        }
    };
    const healthyText = {
        name: "groq",
        isConfigured: () => true,
        supportsVision: () => false,
        generate: async ({ images }) => {
            assert.equal(images.length, 0);
            return JSON.stringify({
                projectTitle: "OCR Fallback Review",
                brief: { overview: "Checkout screen from OCR.", objective: "Build checkout." },
                confirmed: [{ text: "Pay Now button", quote: "Pay Now" }]
            });
        }
    };

    // Case 1: OCR succeeded -> fallback to text provider + disclose OCR-only limitation
    const ocrFallbackRes = await analyzeRequirements(
        {
            conversation: "",
            images: [{ filename: "checkout.png", mime: "image/png", base64: "AAAA", ocrText: "Pay Now", warnings: [] }]
        },
        { providers: [failingVision, healthyText], providerOptions: { maxRetries: 0 } }
    );
    assert.equal(ocrFallbackRes.providerUsed, "groq");
    assert.equal(ocrFallbackRes.analysisMode, "ocr_fallback");
    assert.ok(ocrFallbackRes.analysis.limitations.some((l) => /extracted OCR text only/i.test(l)));

    // Case 2: Vision unavailable AND OCR empty -> must NOT silently succeed on text provider!
    await assert.rejects(
        () => analyzeRequirements(
            {
                conversation: "Client sent a wireframe screenshot.",
                images: [{ filename: "wireframe.png", mime: "image/png", base64: "AAAA", ocrText: "", warnings: [] }]
            },
            { providers: [failingVision, healthyText], providerOptions: { maxRetries: 0 } }
        ),
        (err) => err.statusCode === 503 && /no vision-capable AI provider succeeded and no readable text could be extracted via OCR/i.test(err.message)
    );

    // Direct generateWithFallback requireVision skips non-vision providers
    await assert.rejects(
        () => generateWithFallback(
            { systemPrompt: "s", userPrompt: "u", images: [{ mime: "image/png", base64: "AAAA" }] },
            [healthyText],
            { maxRetries: 0, requireVision: true }
        ),
        (err) => err.statusCode === 503 && err.code === "AI_VISION_UNAVAILABLE"
    );
});

test("Part 3: imageProcessor handles empty OCR, timeout, corrupted image errors, and preserves metadata", async () => {
    const tmpImg = path.resolve(__dirname, "tmp-ocr.png");
    fs.writeFileSync(tmpImg, makeValidPngBuffer());

    try {
        imageProcessor.setOcrRunnerForTesting(async () => "");
        const emptyRes = await imageProcessor.processImage(tmpImg, "empty-ui.png", "image/png");
        assert.equal(emptyRes.filename, "empty-ui.png");
        assert.equal(emptyRes.sourceType, "image");
        assert.equal(emptyRes.ocrStatus, "empty");
        assert.ok(emptyRes.warnings.some((w) => /No readable text detected/i.test(w)));

        imageProcessor.setOcrRunnerForTesting(async () => {
            throw new Error("OCR timeout");
        });
        const timeoutRes = await imageProcessor.processImage(tmpImg, "slow-ui.png", "image/png");
        assert.equal(timeoutRes.ocrStatus, "timeout");
        assert.ok(timeoutRes.warnings.some((w) => /OCR timeout/i.test(w)));

        imageProcessor.setOcrRunnerForTesting(async () => {
            throw new Error("Error attempting to read image: pixRead failed");
        });
        await assert.rejects(
            () => imageProcessor.processImage(tmpImg, "bad-ui.png", "image/png"),
            (err) => err.statusCode === 400 && /corrupted or unreadable/i.test(err.message)
        );
    } finally {
        imageProcessor.setOcrRunnerForTesting(null);
        if (fs.existsSync(tmpImg)) fs.unlinkSync(tmpImg);
    }
});

test("Part 4: Upload validation rejects invalid/corrupted/oversized/too-many files and cleans up ALL temp files including middleware failures", async () => {
    const beforeCount = countTmpFiles();

    // 1. Empty file
    const emptyForm = new FormData();
    emptyForm.append("files", new Blob([], { type: "text/plain" }), "empty.txt");
    const emptyRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: emptyForm
    });
    assert.equal(emptyRes.status, 400);
    assert.equal(countTmpFiles(), beforeCount);

    // 2. Mismatched extension & signature
    const mismatchForm = new FormData();
    mismatchForm.append("files", new Blob(["%PDF-1.7 fake png"], { type: "image/png" }), "fake.png");
    const mismatchRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: mismatchForm
    });
    assert.equal(mismatchRes.status, 400);
    assert.equal(countTmpFiles(), beforeCount);

    // 3. Corrupted image (valid PNG magic bytes but missing IHDR structure)
    const corruptImgForm = new FormData();
    corruptImgForm.append("files", new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02])], { type: "image/png" }), "broken.png");
    const corruptImgRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: corruptImgForm
    });
    assert.equal(corruptImgRes.status, 400);
    assert.equal(countTmpFiles(), beforeCount);

    // 4. Corrupted PDF
    const corruptPdfForm = new FormData();
    corruptPdfForm.append("files", new Blob(["%PDF-1.7\nnot-a-valid-pdf-stream"], { type: "application/pdf" }), "broken.pdf");
    const corruptPdfRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: corruptPdfForm
    });
    assert.equal(corruptPdfRes.status, 400);
    assert.equal(countTmpFiles(), beforeCount);

    // 5. Too many files (> 10) AFTER writing valid files -> middleware error MUST clean up first 10 temp files!
    const manyForm = new FormData();
    for (let i = 0; i < 11; i++) {
        manyForm.append("files", new Blob([`Requirement ${i}`], { type: "text/plain" }), `req-${i}.txt`);
    }
    const manyRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: manyForm
    });
    assert.equal(manyRes.status, 400);
    assert.equal(countTmpFiles(), beforeCount);

    // 6. Total request size > 30 MB (4 files x 8 MB = 32 MB) -> 400 and all temp files cleaned
    const bigForm = new FormData();
    const eightMb = Buffer.alloc(8 * 1024 * 1024, 0x41);
    for (let i = 0; i < 4; i++) {
        bigForm.append("files", new Blob([eightMb], { type: "text/plain" }), `big-${i}.txt`);
    }
    const bigRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: bigForm
    });
    assert.equal(bigRes.status, 400);
    assert.equal(countTmpFiles(), beforeCount);

    // 7. Oversized single file (> 10 MB) following a valid file -> Multer error cleans up prior file!
    const overForm = new FormData();
    overForm.append("files", new Blob(["Valid first file"], { type: "text/plain" }), "first.txt");
    overForm.append("files", new Blob([Buffer.alloc(10 * 1024 * 1024 + 1024, 0x41)], { type: "text/plain" }), "too-big.txt");
    const overRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: overForm
    });
    assert.equal(overRes.status, 400);
    assert.equal(countTmpFiles(), beforeCount);

    // 8. Duplicate attachments deduplicated cleanly and temp files cleaned on success
    let capturedPrompt = "";
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async ({ userPrompt }) => {
        capturedPrompt = userPrompt;
        return JSON.stringify({
            projectTitle: "Dedupe Test",
            brief: { overview: "Build a portal.", objective: "Deliver portal." },
            confirmed: [{ text: "Build a portal", quote: "Unique line from notes." }]
        });
    };
    const dupForm = new FormData();
    dupForm.append("files", new Blob(["Unique line from notes."], { type: "text/plain" }), "dup1.txt");
    dupForm.append("files", new Blob(["Unique line from notes."], { type: "text/plain" }), "dup2.txt");
    const dupRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: dupForm
    });
    assert.equal(dupRes.status, 200);
    const dupJson = await dupRes.json();
    assert.ok(Array.isArray(dupJson.attachmentWarnings));
    assert.ok(dupJson.attachmentWarnings.some((w) => /Skipped duplicate attachment "dup2\.txt"/i.test(w)));
    assert.equal(capturedPrompt.includes("dup1.txt"), true);
    assert.equal(capturedPrompt.includes("dup2.txt"), false);
    assert.equal(countTmpFiles(), beforeCount);
});

test("Part 6 & 7: Real PDF, DOCX, TXT (UTF-8 & UTF-16), PNG, JPEG, WEBP extraction + AI provider delivery + GIF/ZIP rejection + stale temp sweep", async () => {
    const origGeminiGen = geminiProvider.generate;
    const origGeminiCfg = geminiProvider.isConfigured;

    const beforeCount = countTmpFiles();
    const validWebp = Buffer.concat([
        Buffer.from("RIFF"),
        Buffer.from([0x24, 0x00, 0x00, 0x00]),
        Buffer.from("WEBPVP8 "),
        Buffer.alloc(24, 0x00)
    ]);
    const validJpeg = Buffer.from([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
        0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9, 0x00, 0x00
    ]);

    // 1. Reject GIF reliably (not advertised or accepted)
    const gifForm = new FormData();
    gifForm.append("files", new Blob([Buffer.from("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00")], { type: "image/gif" }), "anim.gif");
    const gifRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: gifForm
    });
    assert.equal(gifRes.status, 400);
    assert.match((await gifRes.json()).error, /GIF/i);

    // 2. Reject fake ZIP disguised as .docx
    const fakeZipDocx = buildMinimalZipBuffer([{ name: "readme.txt", content: "not a word doc" }]);
    const zipForm = new FormData();
    zipForm.append("files", new Blob([fakeZipDocx], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), "fake.docx");
    const zipRes = await fetch(`${baseUrl}/api/analyse`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-rel" },
        body: zipForm
    });
    assert.equal(zipRes.status, 400);
    assert.match((await zipRes.json()).error, /DOCX archive/i);

    // 3. Upload real PDF + real DOCX + UTF-16 TXT + WEBP + JPEG -> verify extracted contents & images reach Gemini
    const pdfBytes = makeRealPdfBuffer([
        "Page one client requirement: Users must reset passwords via email.",
        "Page two client requirement: Admins export monthly CSV audit logs."
    ]);
    const docxBytes = makeRealDocxBuffer("DOCX client requirement: Support SSO login for enterprise accounts.");
    const utf16Txt = Buffer.concat([
        Buffer.from([0xff, 0xfe]),
        Buffer.from("TXT UTF-16 client requirement: Display regional tax breakdown at checkout.", "utf16le")
    ]);

    let capturedPrompt = "";
    let capturedImages = [];
    geminiProvider.isConfigured = () => true;
    geminiProvider.generate = async ({ userPrompt, images }) => {
        capturedPrompt = userPrompt;
        capturedImages = images || [];
        return JSON.stringify({
            projectTitle: "Multi-Format Upload System",
            brief: {
                overview: "Supports PDF, DOCX, TXT, and images.",
                problemStatement: "Clients send mixed files.",
                proposedSolution: "Unified extraction pipeline.",
                objectives: ["Extract multi-format files accurately"],
                targetUsers: ["Analysts"],
                scope: "Phase 1",
                functionalRequirements: ["Password reset", "SSO login", "Tax breakdown", "UI wireframe review"],
                constraints: [],
                deliverables: ["Web app"]
            },
            confirmed: [
                {
                    id: "req-pdf",
                    text: "Users must reset passwords via email.",
                    evidence: { quote: "Users must reset passwords via email.", sourceType: "document", filename: "requirements.pdf", pageNumber: 1 }
                },
                {
                    id: "req-docx",
                    text: "Support SSO login for enterprise accounts.",
                    evidence: { quote: "Support SSO login for enterprise accounts.", sourceType: "document", filename: "enterprise.docx", pageNumber: null }
                },
                {
                    id: "req-txt",
                    text: "Display regional tax breakdown at checkout.",
                    evidence: { quote: "Display regional tax breakdown at checkout.", sourceType: "document", filename: "notes.txt", pageNumber: null }
                }
            ],
            unclear: [],
            missing: [],
            checklist: [
                { id: "chk-1", title: "Build SSO", description: "Enterprise SSO", category: "deliverable", priority: "high", status: "pending", sourceRequirementId: "req-docx", reason: "Enterprise requirement" }
            ],
            questions: []
        });
    };

    imageProcessor.setOcrRunnerForTesting(async (filePath) => {
        // Ensure temp files use randomized UUID.tmp names (never browser originalname)
        assert.match(path.basename(filePath), /^[0-9a-f-]{36}\.tmp$/i);
        return "Screen mockup label";
    });

    try {
        const multiForm = new FormData();
        multiForm.append("files", new Blob([pdfBytes], { type: "application/pdf" }), "requirements.pdf");
        multiForm.append("files", new Blob([docxBytes], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }), "enterprise.docx");
        multiForm.append("files", new Blob([utf16Txt], { type: "application/octet-stream" }), "notes.txt");
        multiForm.append("files", new Blob([validWebp], { type: "image/webp" }), "screen.webp");
        multiForm.append("files", new Blob([validJpeg], { type: "image/jpeg" }), "photo.jpg");

        const multiRes = await fetch(`${baseUrl}/api/analyse`, {
            method: "POST",
            headers: { Authorization: "Bearer tok-rel" },
            body: multiForm
        });
        assert.equal(multiRes.status, 200);
        const multiJson = await multiRes.json();

        assert.equal(multiJson.confirmed.length, 3);
        assert.equal(multiJson.confirmed[0].evidence.filename, "requirements.pdf");
        assert.equal(multiJson.confirmed[0].evidence.pageNumber, 1);
        assert.ok(capturedPrompt.includes("Page one client requirement: Users must reset passwords via email."));
        assert.ok(capturedPrompt.includes("Support SSO login for enterprise accounts."));
        assert.ok(capturedPrompt.includes("Display regional tax breakdown at checkout."));
        assert.equal(capturedImages.length, 2);
        assert.deepEqual(capturedImages.map((i) => i.mime).sort(), ["image/jpeg", "image/webp"]);
        assert.equal(countTmpFiles(), beforeCount);

        // 4. Stale temp file sweep removes orphaned files safely
        const stalePath = path.join(TMP_UPLOAD_DIR, "orphaned-stale-upload.tmp");
        fs.writeFileSync(stalePath, "abandoned");
        const past = new Date(Date.now() - 60 * 60 * 1000);
        fs.utimesSync(stalePath, past, past);
        const swept = cleanupStaleTempFiles(10 * 60 * 1000);
        assert.ok(swept >= 1);
        assert.equal(fs.existsSync(stalePath), false);
    } finally {
        geminiProvider.generate = origGeminiGen;
        geminiProvider.isConfigured = origGeminiCfg;
        imageProcessor.setOcrRunnerForTesting(null);
    }
});
