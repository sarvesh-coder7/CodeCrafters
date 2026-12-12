const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = path.resolve(__dirname, "../data/test-api.db");

const app = require("../src/app");
const db = require("../src/config/database");
const { validateUploadedFile } = require("../src/utils/fileValidation");

let server;
let baseUrl;

test.before(async () => {
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${server.address().port}`;
});

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    try {
        db.close();
    } catch (_err) {
        // ignore if already closed
    }
    for (const suffix of ["", "-shm", "-wal"]) {
        const file = `${process.env.DATABASE_URL}${suffix}`;
        if (fs.existsSync(file)) {
            try {
                fs.unlinkSync(file);
            } catch (_err) {
                // ignore Windows file lock
            }
        }
    }
});

test("GET /api/health returns 200 and diagnostic status", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(["healthy", "degraded"].includes(data.status));
    assert.ok(typeof data.supabase?.connected === "boolean");
    assert.ok(typeof data.supabase?.authConnected === "boolean");
});

test("GET /api/ai/health returns provider configuration without secrets", async () => {
    const res = await fetch(`${baseUrl}/api/ai/health`);
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.success, true);
    assert.ok(Array.isArray(data.providers));
    const text = JSON.stringify(data);
    assert.equal(text.includes("gsk_"), false);
});

test("Protected endpoints reject unauthenticated requests with 401", async () => {
    for (const [method, url] of [
        ["GET", "/api/auth/me"],
        ["GET", "/api/users/me"],
        ["POST", "/api/analyse"],
        ["POST", "/api/analyzer/analyze"],
        ["GET", "/api/history"]
    ]) {
        const res = await fetch(`${baseUrl}${url}`, { method });
        assert.equal(res.status, 401, `${method} ${url} should return 401`);
    }
});

test("Unknown API routes return 404 JSON", async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res.status, 404);
    const data = await res.json();
    assert.equal(data.success, false);
});

test("Frontend HTML pages are served from frontend/ directory", async () => {
    for (const page of ["/index.html", "/login.html", "/registration.html", "/analysepage.html", "/history.html"]) {
        const res = await fetch(`${baseUrl}${page}`);
        assert.equal(res.status, 200, `${page} should return 200`);
    }
});

test("validateUploadedFile rejects unsupported file extensions", () => {
    const tmpExe = path.resolve(__dirname, "temp-test.exe");
    fs.writeFileSync(tmpExe, "MZ");
    try {
        const check = validateUploadedFile(tmpExe, "application/octet-stream", "malware.exe");
        assert.equal(check.valid, false);
    } finally {
        if (fs.existsSync(tmpExe)) fs.unlinkSync(tmpExe);
    }
});
