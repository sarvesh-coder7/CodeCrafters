import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

process.env.NODE_ENV = "test";
process.env.DB_ADAPTER = "sqlite";
process.env.DATABASE_URL = path.resolve(__dirname, "../backend/data/test-demo-browser-smoke.db");
process.env.OTP_ENCRYPTION_KEY = "demo-browser-smoke-key";
process.env.SMTP_HOST = "smtp.gmail.com";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "sender@example.com";
process.env.SMTP_PASSWORD = "app-password";
process.env.SENDER_EMAIL = "sender@example.com";
process.env.SENDER_NAME = "BriefReady";

const env = require("../backend/src/config/env.js");
const db = require("../backend/src/config/database.js");
const app = require("../backend/src/app.js");
const supabaseConfig = require("../backend/src/config/supabase.js");
const emailService = require("../backend/src/services/emailService.js");

const EDGE_PATHS = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
];

function findBrowserExecutable() {
    return EDGE_PATHS.find((p) => fs.existsSync(p)) || null;
}

class CdpClient {
    constructor(wsUrl) {
        this.wsUrl = wsUrl;
        this.nextId = 1;
        this.pending = new Map();
    }

    async connect() {
        this.ws = new WebSocket(this.wsUrl);
        await new Promise((resolve, reject) => {
            this.ws.addEventListener("open", resolve, { once: true });
            this.ws.addEventListener("error", reject, { once: true });
        });
        this.ws.addEventListener("message", (ev) => {
            const msg = JSON.parse(String(ev.data));
            if (msg.id && this.pending.has(msg.id)) {
                const { resolve, reject } = this.pending.get(msg.id);
                this.pending.delete(msg.id);
                if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
                else resolve(msg.result);
            }
        });
    }

    send(method, params = {}) {
        const id = this.nextId++;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                if (this.pending.has(id)) {
                    this.pending.delete(id);
                    reject(new Error(`CDP timeout waiting for ${method}`));
                }
            }, 15000);
            this.pending.set(id, {
                resolve: (res) => { clearTimeout(timer); resolve(res); },
                reject: (err) => { clearTimeout(timer); reject(err); }
            });
            this.ws.send(JSON.stringify({ id, method, params }));
        });
    }

    async evaluate(expression) {
        const res = await this.send("Runtime.evaluate", {
            expression,
            awaitPromise: true,
            returnByValue: true
        });
        if (res.exceptionDetails) {
            throw new Error(`Page evaluation error: ${res.exceptionDetails.text || JSON.stringify(res.exceptionDetails)}`);
        }
        return res.result ? res.result.value : undefined;
    }

    close() {
        try { this.ws?.close(); } catch (_err) {}
    }
}

async function waitFor(fn, description, timeoutMs = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        const val = await fn();
        if (val) return val;
        await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`Timed out waiting for: ${description}`);
}

async function main() {
    const browserExe = findBrowserExecutable();
    assert.ok(browserExe, "Headless Edge/Chrome executable not found on system.");

    const origDemo = { ...env.demo };
    const origSignIn = supabaseConfig.supabase.auth.signInWithPassword;
    const origGetUser = supabaseConfig.supabase.auth.getUser;
    const origListUsers = supabaseConfig.supabaseAdmin.auth.admin.listUsers;
    const origSignOut = supabaseConfig.supabaseAdmin.auth.admin.signOut;

    const demoEmail = "judge.demo.smoke@example.com";
    const demoPassword = "DemoSmokePassword123!";
    const demoUserId = `demo-smoke-${crypto.randomUUID()}`;
    const ordinaryEmail = "ordinary.smoke@example.com";
    const ordinaryPassword = "OrdinaryPassword123!";
    const ordinaryUserId = `ordinary-smoke-${crypto.randomUUID()}`;

    env.demo.enabled = true;
    env.demo.email = demoEmail;
    env.demo.password = demoPassword;

    let otpCount = 0;
    emailService.setTransporterForTesting({
        verify: async () => true,
        sendMail: async () => {
            otpCount += 1;
            return { messageId: `demo-smoke-otp-${otpCount}` };
        }
    });

    const users = [
        {
            id: demoUserId,
            email: demoEmail,
            password: demoPassword,
            email_confirmed_at: "2026-12-12T00:00:00Z",
            created_at: "2026-12-12T00:00:00Z",
            user_metadata: { full_name: "Judge Demo Account", phone: "", otp_verified: true },
            app_metadata: { demo_account: true, role: "demo" }
        },
        {
            id: ordinaryUserId,
            email: ordinaryEmail,
            password: ordinaryPassword,
            email_confirmed_at: "2026-12-12T00:00:00Z",
            created_at: "2026-12-12T00:00:00Z",
            user_metadata: { full_name: "Ordinary User", phone: "+15550009999", otp_verified: true },
            app_metadata: {}
        }
    ];

    supabaseConfig.supabaseAdmin.auth.admin.listUsers = async () => ({
        data: { users },
        error: null
    });
    supabaseConfig.supabaseAdmin.auth.admin.signOut = async () => ({ error: null });
    supabaseConfig.supabase.auth.signInWithPassword = async ({ email, password }) => {
        const u = users.find((x) => x.email === String(email || "").toLowerCase() && x.password === password);
        if (!u) return { data: { user: null, session: null }, error: { message: "Invalid credentials" } };
        return {
            data: {
                user: u,
                session: {
                    access_token: `tok-${u.id}`,
                    refresh_token: `ref-${u.id}`,
                    expires_in: 3600
                }
            },
            error: null
        };
    };
    supabaseConfig.supabase.auth.getUser = async (token) => {
        const id = String(token || "").replace("tok-", "");
        const u = users.find((x) => x.id === id);
        return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: "Invalid token" } };
    };

    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "briefready-demo-edge-"));
    const debugPort = 9400 + Math.floor(Math.random() * 400);
    const browserProc = spawn(
        browserExe,
        [
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            `--remote-debugging-port=${debugPort}`,
            `--user-data-dir=${userDataDir}`,
            "about:blank"
        ],
        { stdio: "ignore" }
    );

    let cdp;
    try {
        const target = await waitFor(async () => {
            try {
                const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
                const list = await res.json();
                return Array.isArray(list) ? list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) : null;
            } catch {
                return null;
            }
        }, "browser CDP page target");

        cdp = new CdpClient(target.webSocketDebuggerUrl);
        await cdp.connect();
        await cdp.send("Page.enable");
        await cdp.send("Runtime.enable");

        const results = [];
        const record = (name) => {
            results.push(name);
            console.log(`PASS: ${name}`);
        };

        // 1. Fresh browser on login.html -> Judge Demo panel & credentials visible
        await cdp.send("Page.navigate", { url: `${baseUrl}/login.html` });
        await waitFor(
            () => cdp.evaluate("!document.getElementById('judgeDemoPanel').hidden && document.getElementById('demoAccountEmailValue').textContent.includes('judge.demo.smoke@example.com')"),
            "Judge Demo panel displays public credentials"
        );
        const hasButtons = await cdp.evaluate(`
            Boolean(document.getElementById('copyDemoEmailBtn')) &&
            Boolean(document.getElementById('copyDemoPasswordBtn')) &&
            Boolean(document.getElementById('tryDemoBtn'))
        `);
        assert.equal(hasButtons, true);
        record("Judge Demo panel displays email, password, copy buttons, and Try Demo Account button");

        // 2. Ordinary login still enforces OTP
        await cdp.evaluate(`
            (() => {
                document.getElementById('loginEmail').value = ${JSON.stringify(ordinaryEmail)};
                document.getElementById('loginPassword').value = ${JSON.stringify(ordinaryPassword)};
                document.getElementById('loginForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("!document.getElementById('loginOtpSection').hidden"), "ordinary user login requires OTP");
        assert.equal(otpCount, 1);
        record("Ordinary user login still enforces two-step email OTP");

        // 3. One-click Try Demo Account -> no OTP, HttpOnly cookie, redirects to BrightCare sample project
        await cdp.evaluate("document.getElementById('tryDemoBtn').click()");
        await waitFor(
            () => cdp.evaluate("window.location.pathname.endsWith('/analysepage.html') && !document.getElementById('demoWorkspaceBanner').hidden && document.querySelector('.brief-review__title')?.textContent?.includes('BrightCare Dental')"),
            "one-click demo login loads BrightCare Dental sample project"
        );
        assert.equal(otpCount, 1, "Demo login must not send email OTP");
        record("One-click demo login succeeds without OTP and opens pre-seeded BrightCare Dental sample project");

        // 4. Verify all 3 Round 2 improvements + evidence + priorities + statuses + questions are present
        const sampleCheck = await cdp.evaluate(`
            (() => {
                const text = document.getElementById('analysisResultSection').textContent;
                const quotes = document.querySelectorAll('.brief-confirmed-card__quote').length;
                const priorities = Array.from(document.querySelectorAll('.brief-checklist-priority-select')).map((s) => s.value);
                const statuses = Array.from(document.querySelectorAll('.brief-checklist-status-select')).map((s) => s.value);
                const questions = document.querySelectorAll('.brief-copy-question-btn').length;
                return {
                    hasUnclear: text.includes('Conflicting deposit rule'),
                    hasMissing: text.includes('Clinic timezone'),
                    quotes,
                    hasAllPriorities: priorities.includes('high') && priorities.includes('medium') && priorities.includes('low'),
                    hasStatuses: statuses.includes('completed') && statuses.includes('pending'),
                    questions
                };
            })()
        `);
        assert.equal(sampleCheck.hasUnclear, true);
        assert.equal(sampleCheck.hasMissing, true);
        assert.ok(sampleCheck.quotes >= 3);
        assert.equal(sampleCheck.hasAllPriorities, true);
        assert.equal(sampleCheck.hasStatuses, true);
        assert.ok(sampleCheck.questions >= 3);
        record("Sample project demonstrates verified evidence, unclear/missing gaps, mixed priorities/statuses, and questions");

        // 5. Edit brief, modify checklist item, change priority, mark pending task completed, copy questions, export PDF
        await cdp.evaluate("document.querySelector('.brief-edit-btn').click()");
        await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.brief-edit-form'))"), "brief edit form opens");
        await cdp.evaluate(`
            (() => {
                const titleInput = document.querySelector('.brief-edit-form input.brief-edit-field__input');
                titleInput.value = 'BrightCare Dental Portal (Judge Edited)';
                document.querySelector('.brief-edit-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("document.querySelector('.brief-review__title')?.textContent?.includes('Judge Edited')"), "edited brief title saved");

        await cdp.evaluate(`
            (() => {
                const items = Array.from(document.querySelectorAll('.brief-checklist__item'));
                const target = items[items.length - 1];
                const priSel = target.querySelector('.brief-checklist-priority-select');
                priSel.value = 'high';
                priSel.dispatchEvent(new Event('change', { bubbles: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("Array.from(document.querySelectorAll('.brief-checklist-priority-select')).pop()?.value === 'high'"), "priority change persisted");

        await cdp.evaluate(`
            (() => {
                const items = Array.from(document.querySelectorAll('.brief-checklist__item'));
                const target = items[items.length - 1];
                target.querySelector('.brief-checklist-toggle-btn').click();
            })()
        `);
        await waitFor(() => cdp.evaluate("Array.from(document.querySelectorAll('.brief-checklist-status-select')).pop()?.value === 'completed'"), "task completion persisted");

        await cdp.evaluate("document.querySelector('.brief-copy-questions-btn').click()");
        await cdp.evaluate("document.querySelector('.brief-export-pdf-btn').click()");
        await new Promise((r) => setTimeout(r, 300));
        const pdfErrHidden = await cdp.evaluate("document.querySelector('.brief-export-status').hidden");
        assert.equal(pdfErrHidden, true);
        record("Interactive brief edit, priority change, task completion, question copy, and PDF export succeed");

        // 6. Refresh browser and confirm persisted state survives reload
        await cdp.send("Page.reload", {});
        await waitFor(
            () => cdp.evaluate("document.querySelector('.brief-review__title')?.textContent?.includes('Judge Edited') && Array.from(document.querySelectorAll('.brief-checklist-priority-select')).pop()?.value === 'high' && Array.from(document.querySelectorAll('.brief-checklist-status-select')).pop()?.value === 'completed'"),
            "edited brief and checklist changes persist after browser refresh"
        );
        record("Edited demo brief, priority, and task completion persist after browser refresh");

        // 7. Restore Sample Data restores original BrightCare Dental state
        await cdp.evaluate("document.getElementById('demoResetBtn').click()");
        await waitFor(
            () => cdp.evaluate("document.querySelector('.brief-review__title')?.textContent?.includes('Sample Review') && Array.from(document.querySelectorAll('.brief-checklist-priority-select')).pop()?.value === 'low'"),
            "Restore Sample Data resets original sample brief and checklist"
        );
        record("Restore Sample Data cleanly restores original sample workspace");

        // 8. Profile page enforces read-only demo lock
        await cdp.send("Page.navigate", { url: `${baseUrl}/profile.html` });
        await waitFor(
            () => cdp.evaluate("!document.getElementById('profileStatus').hidden && document.getElementById('editProfileBtn').hidden && document.getElementById('deleteAccountBtn').hidden"),
            "profile page enforces read-only demo safety lock"
        );
        record("Demo account profile edit and account deletion controls are locked in UI");

        console.log(`\nALL ${results.length} JUDGE DEMO BROWSER SMOKE CHECKS PASSED.`);
    } finally {
        cdp?.close();
        try { browserProc.kill(); } catch (_err) {}
        supabaseConfig.supabase.auth.signInWithPassword = origSignIn;
        supabaseConfig.supabase.auth.getUser = origGetUser;
        supabaseConfig.supabaseAdmin.auth.admin.listUsers = origListUsers;
        supabaseConfig.supabaseAdmin.auth.admin.signOut = origSignOut;
        Object.assign(env.demo, origDemo);
        server.closeAllConnections?.();
        await new Promise((r) => server.close(r));
        try { db.close(); } catch (_e) {}
        for (const suffix of ["", "-shm", "-wal"]) {
            const f = `${process.env.DATABASE_URL}${suffix}`;
            if (fs.existsSync(f)) try { fs.unlinkSync(f); } catch (_e) {}
        }
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_e) {}
    }
}

main().catch((err) => {
    console.error("Judge demo browser smoke failed:", err);
    process.exitCode = 1;
});
