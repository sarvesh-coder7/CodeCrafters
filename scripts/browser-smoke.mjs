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
process.env.DATABASE_URL = path.resolve(__dirname, "../backend/data/test-browser-smoke.db");
process.env.SMTP_HOST = "smtp.gmail.com";
process.env.SMTP_PORT = "587";
process.env.SMTP_USER = "sender@example.com";
process.env.SMTP_PASSWORD = "app-password";
process.env.SENDER_EMAIL = "sender@example.com";
process.env.SENDER_NAME = "BriefReady";

const db = require("../backend/src/config/database.js");
const app = require("../backend/src/app.js");
const supabaseConfig = require("../backend/src/config/supabase.js");
const emailService = require("../backend/src/services/emailService.js");
const chatService = require("../backend/src/services/chatService.js");
const groqProvider = require("../backend/src/ai/providers/groqProvider.js");
const geminiProvider = require("../backend/src/ai/providers/geminiProvider.js");
const astraProvider = require("../backend/src/ai/providers/astraProvider.js");
const grokProvider = require("../backend/src/ai/providers/grokProvider.js");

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
        this.events = [];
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
            } else if (msg.method) {
                this.events.push(msg);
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

    const sentEmails = [];
    const mockUsers = new Map();
    const mockChats = new Map();
    let mockMessages = [];

    emailService.setTransporterForTesting({
        verify: async () => true,
        sendMail: async (mail) => {
            sentEmails.push(mail);
            return { messageId: `smoke-${sentEmails.length}` };
        }
    });

    supabaseConfig.supabaseAdmin.auth.admin.createUser = async ({ email, password, email_confirm, user_metadata }) => {
        const id = `smoke-user-${mockUsers.size + 1}`;
        const user = { id, email, password, email_confirmed_at: email_confirm ? new Date().toISOString() : null, user_metadata: user_metadata || {} };
        mockUsers.set(id, user);
        return { data: { user }, error: null };
    };
    supabaseConfig.supabaseAdmin.auth.admin.updateUserById = async (id, attrs) => {
        const u = mockUsers.get(id);
        if (!u) return { data: null, error: { message: "Not found" } };
        if (attrs.email_confirm === true) u.email_confirmed_at = new Date().toISOString();
        return { data: { user: u }, error: null };
    };
    supabaseConfig.supabaseAdmin.auth.admin.getUserById = async (id) => {
        const u = mockUsers.get(id);
        return u ? { data: { user: u }, error: null } : { data: null, error: { message: "Not found" } };
    };
    supabaseConfig.supabaseAdmin.auth.admin.listUsers = async () => ({ data: { users: Array.from(mockUsers.values()) }, error: null });
    supabaseConfig.supabaseAdmin.from = () => ({ upsert: async () => ({ error: null }), select: () => ({ limit: async () => ({ data: [{ id: "1" }], error: null }) }) });
    supabaseConfig.supabase.auth.signInWithPassword = async ({ email, password }) => {
        const u = Array.from(mockUsers.values()).find((x) => x.email === email);
        if (!u || u.password !== password || !u.email_confirmed_at) return { data: { user: null, session: null }, error: { message: "Invalid credentials" } };
        return { data: { user: u, session: { access_token: `tok-${u.id}`, refresh_token: `ref-${u.id}`, expires_in: 3600 } }, error: null };
    };
    supabaseConfig.supabase.auth.getUser = async (token) => {
        const u = mockUsers.get(String(token || "").replace("tok-", ""));
        return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: "Invalid" } };
    };

    const userIdFromToken = (t) => String(t || "").replace("tok-", "");
    chatService.listConversations = async ({ userId, accessToken }) => {
        const uid = userId || userIdFromToken(accessToken);
        return Array.from(mockChats.values()).filter((c) => c.user_id === uid);
    };
    chatService.getConversationWithMessages = async ({ userId, accessToken, conversationId }) => {
        const uid = userId || userIdFromToken(accessToken);
        const c = mockChats.get(conversationId);
        if (!c || c.user_id !== uid) return null;
        return { conversation: c, messages: mockMessages.filter((m) => m.conversation_id === conversationId) };
    };
    chatService.renameConversation = async ({ userId, accessToken, conversationId, title }) => {
        const uid = userId || userIdFromToken(accessToken);
        const c = mockChats.get(conversationId);
        if (!c || c.user_id !== uid) return null;
        c.title = title;
        c.updated_at = new Date().toISOString();
        return c;
    };
    chatService.saveChatExchange = async ({ accessToken, userId, conversationId, titleSeed, userMessageText, assistantPayload }) => {
        const uid = userId || userIdFromToken(accessToken);
        let c = conversationId ? mockChats.get(conversationId) : null;
        if (!c) {
            c = { id: crypto.randomUUID(), user_id: uid, title: chatService.generateConversationTitle(titleSeed), created_at: new Date().toISOString(), updated_at: new Date().toISOString() };
            mockChats.set(c.id, c);
        }
        const now = new Date().toISOString();
        const uMsg = { id: crypto.randomUUID(), conversation_id: c.id, role: "user", content: userMessageText, created_at: now };
        const aMsg = { id: crypto.randomUUID(), conversation_id: c.id, role: "assistant", content: JSON.stringify(assistantPayload), created_at: now };
        mockMessages.push(uMsg, aMsg);
        return { conversation: c, messages: [uMsg, aMsg] };
    };

    geminiProvider.isConfigured = () => false;
    astraProvider.isConfigured = () => false;
    grokProvider.isConfigured = () => false;
    let forceAiFailure = false;
    groqProvider.isConfigured = () => true;
    groqProvider.generate = async () => {
        if (forceAiFailure) {
            const err = new Error("Simulated temporary AI outage");
            err.statusCode = 503;
            throw err;
        }
        return JSON.stringify({
        projectTitle: "Northstar Dental Clinic Booking Portal",
        brief: {
            overview: "Online patient registration and appointment booking portal for a dental clinic.",
            objective: "Replace manual phone scheduling with online bookings, automated reminders, and daily staff schedules."
        },
        confirmed: [
            {
                text: "New patients can register with email and book a dentist slot online.",
                quote: "New patients must be able to register with their email and book a dentist slot online."
            },
            {
                text: "Automated 24-hour email reminders for returning patients.",
                quote: "Returning patients should receive automatic email appointment reminders 24 hours before their visit."
            },
            {
                text: "Fabricated insurance claim verification",
                quote: "This quote was invented by AI."
            }
        ],
        unclear: ["Online card deposits vs in-clinic payment preference"],
        missing: ["Cancellation notice window and clinic timezone"],
        checklist: ["Confirm appointment slot duration rules"],
        questions: ["Will deposits be required for all appointments or only first-time patients?"]
        });
    };

    const server = http.createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "briefready-edge-"));
    const debugPort = 9300 + Math.floor(Math.random() * 500);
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
        const targets = await waitFor(async () => {
            try {
                const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
                const list = await res.json();
                return Array.isArray(list) ? list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) : null;
            } catch {
                return null;
            }
        }, "headless Edge DevTools endpoint");

        cdp = new CdpClient(targets.webSocketDebuggerUrl);
        await cdp.connect();
        await cdp.send("Page.enable");
        await cdp.send("Runtime.enable");
        await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

        const results = [];
        const record = (name, ok, detail = "") => {
            results.push({ name, ok, detail });
            console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail ? ` (${detail})` : ""}`);
            if (!ok) throw new Error(`${name} failed: ${detail}`);
        };

        // 1. Verify all 7 pages render at Desktop (1280px) and Mobile (375px) without overflow or uncaught exceptions
        for (const pageFile of ["index.html", "about.html", "login.html", "registration.html", "analysepage.html", "history.html", "profile.html"]) {
            cdp.events.length = 0;
            await cdp.send("Page.navigate", { url: `${baseUrl}/${pageFile}` });
            await waitFor(() => cdp.evaluate("document.readyState === 'complete'"), `${pageFile} readyState`);
            await new Promise((r) => setTimeout(r, 120));

            const desktopCheck = await cdp.evaluate("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, title: document.title })");
            assert.ok(desktopCheck.sw <= desktopCheck.iw, `${pageFile} desktop horizontal overflow ${desktopCheck.sw} > ${desktopCheck.iw}`);

            await cdp.send("Emulation.setDeviceMetricsOverride", { width: 375, height: 812, deviceScaleFactor: 1, mobile: true });
            await new Promise((r) => setTimeout(r, 80));
            const mobileCheck = await cdp.evaluate("({ sw: document.documentElement.scrollWidth, iw: window.innerWidth })");
            assert.ok(mobileCheck.sw <= mobileCheck.iw, `${pageFile} mobile horizontal overflow ${mobileCheck.sw} > ${mobileCheck.iw}`);
            await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

            const exceptions = cdp.events.filter((e) => e.method === "Runtime.exceptionThrown");
            assert.equal(exceptions.length, 0, `${pageFile} threw runtime exception: ${JSON.stringify(exceptions)}`);
        }
        record("All 7 pages render cleanly on desktop (1280px) & mobile (375px) with zero JS exceptions or overflow", true);

        // 2. Interactive registration + OTP verification in live DOM
        await cdp.send("Page.navigate", { url: `${baseUrl}/registration.html` });
        await waitFor(() => cdp.evaluate("Boolean(document.getElementById('registrationForm'))"), "registration form ready");
        await cdp.evaluate(`
            (() => {
                document.getElementById('fullName').value = 'Smoke Judge';
                document.getElementById('email').value = 'smoke.judge@example.com';
                document.getElementById('phone').value = '+15550001111';
                document.getElementById('password').value = 'Password123!';
                document.getElementById('registrationForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("!document.getElementById('registrationOtpSection').hidden"), "registration OTP step visible");
        const regOtp = sentEmails.at(-1).text.match(/Your Verification Code:\s*(\d{6})/)[1];
        await cdp.evaluate(`
            (() => {
                const digits = Array.from(document.querySelectorAll('#regOtpInputs .otp-digit'));
                '${regOtp}'.split('').forEach((ch, idx) => { digits[idx].value = ch; });
                document.getElementById('verifyRegOtpBtn').click();
            })()
        `);
        await waitFor(() => cdp.evaluate("window.location.pathname.endsWith('/analysepage.html')"), "redirect to analysepage.html after OTP verification");
        await waitFor(() => cdp.evaluate("!document.getElementById('analyseContent').hidden && Boolean(document.getElementById('navLogoutBtn'))"), "authenticated workspace visible");
        record("Browser Registration -> Email OTP -> Verified redirect to Analyse workspace & Navbar Logout control", true);

        // 3. Load example client requirement (verify it does NOT auto-submit) -> Prepare Brief -> View 6 sections & Verified Quotes
        await cdp.evaluate("document.getElementById('loadExampleBriefBtn').click()");
        const filled = await cdp.evaluate("document.getElementById('conversation').value");
        assert.ok(filled.includes("Northstar Dental Clinic"), "Example brief loaded into textarea");
        const stillHidden = await cdp.evaluate("document.getElementById('analysisResultSection').hidden");
        assert.equal(stillHidden, true, "Example button must NOT auto-submit");

        await cdp.evaluate("document.getElementById('sendButton').click()");
        await waitFor(() => cdp.evaluate("!document.getElementById('analysisResultSection').hidden && document.querySelectorAll('.brief-confirmed-card').length > 0"), "analysis results rendered");

        const uiReport = await cdp.evaluate(`
            (() => ({
                title: document.querySelector('.brief-review__title')?.textContent || '',
                confirmedCount: document.querySelectorAll('.brief-confirmed-card').length,
                unclearCount: document.querySelectorAll('.brief-unclear-card').length,
                missingCount: document.querySelectorAll('.brief-missing-list__item').length,
                checklistCount: document.querySelectorAll('.brief-checklist__item').length,
                questionsCount: document.querySelectorAll('.brief-questions-list__item').length,
                quoteText: document.querySelector('.brief-confirmed-card__quote')?.textContent || '',
                hasInventedQuote: document.getElementById('analysisResultSection').textContent.includes('This quote was invented by AI.')
            }))()
        `);
        assert.equal(uiReport.title, "Northstar Dental Clinic Booking Portal");
        assert.equal(uiReport.confirmedCount, 2);
        assert.equal(uiReport.unclearCount, 2); // 1 explicit + 1 demoted unverified
        assert.equal(uiReport.missingCount, 1);
        assert.equal(uiReport.checklistCount, 1);
        assert.equal(uiReport.questionsCount, 1);
        assert.equal(uiReport.hasInventedQuote, false, "Fabricated quote must never render in UI");
        record("Browser Example Brief -> Prepare Brief -> 6 sections rendered & fabricated quote excluded", true, `confirmed=${uiReport.confirmedCount}, unclear=${uiReport.unclearCount}`);

        // 3b. Verify frontend upload validation keeps valid files when rejecting unsupported/empty files & shows file size
        await cdp.evaluate(`
            (() => {
                const docInput = document.getElementById('documentInput');
                const dt = new DataTransfer();
                dt.items.add(new File(['Valid scope requirement: email login.'], 'valid-scope.txt', { type: 'text/plain' }));
                dt.items.add(new File([], 'empty.txt', { type: 'text/plain' }));
                dt.items.add(new File(['legacy'], 'old.doc', { type: 'application/msword' }));
                Object.defineProperty(docInput, 'files', { value: dt.files, configurable: true });
                docInput.dispatchEvent(new Event('change', { bubbles: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("document.querySelectorAll('.attachment-card').length === 1 && Boolean(document.querySelector('.attachment-size'))"), "valid attachment kept with file size rendered");
        const uploadUiCheck = await cdp.evaluate(`
            (() => ({
                count: document.querySelectorAll('.attachment-card').length,
                name: document.querySelector('.attachment-name')?.textContent.trim() || '',
                sizeText: document.querySelector('.attachment-size')?.textContent.trim() || '',
                msg: document.getElementById('analyseMessage')?.textContent || ''
            }))()
        `);
        assert.equal(uploadUiCheck.count, 1);
        assert.equal(uploadUiCheck.name, "valid-scope.txt");
        assert.match(uploadUiCheck.sizeText, /B|KB/);
        assert.match(uploadUiCheck.msg, /empty\.txt/i);
        await cdp.evaluate("document.querySelector('.remove-attachment').click()");
        await waitFor(() => cdp.evaluate("document.querySelectorAll('.attachment-card').length === 0"), "attachment removed cleanly");
        record("Browser upload validation preserves valid attachments, displays file sizes/warnings, and removes cleanly", true);

        // 4. Reload analysepage.html with active ?chat= URL & verify persisted session + conversation reload without duplicate analysis
        await cdp.send("Page.reload", {});
        await new Promise((r) => setTimeout(r, 250));
        await waitFor(() => cdp.evaluate("!document.getElementById('analysisResultSection').hidden && document.querySelectorAll('.chat-history-item.active').length === 1"), "reloaded active conversation and report");
        record("Browser Refresh restores session, active chat selection, and persisted analysis without duplicates", true);

        // 4b. Edit Project Brief inline in browser -> Save -> verify updated title & overview render and persist
        await cdp.evaluate("document.querySelector('.brief-edit-btn').click()");
        await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.brief-edit-form'))"), "brief edit form open");
        await cdp.evaluate(`
            (() => {
                document.querySelector('.brief-edit-field__input').value = 'Northstar Dental Edited Brief';
                document.querySelector('.brief-edit-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("document.querySelector('.brief-review__title')?.textContent === 'Northstar Dental Edited Brief'"), "edited brief title saved and rendered");
        assert.equal(await cdp.evaluate("Boolean(document.querySelector('.brief-toggle-original-btn'))"), true, "Original AI brief comparison toggle rendered after edit");
        assert.equal(await cdp.evaluate("Boolean(document.querySelector('.brief-evidence-chip'))"), true, "Evidence source metadata chips rendered");
        record("Browser inline Project Brief editing saves, preserves Original AI comparison, and renders evidence metadata", true);

        // 4b2. Edit confirmed requirement materially -> marks Needs Re-verification while preserving original quote
        await cdp.evaluate("document.querySelector('.brief-req-edit-btn').click()");
        await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.brief-req-edit-form'))"), "requirement edit form open");
        await cdp.evaluate(`
            (() => {
                document.querySelector('.brief-req-edit-form textarea').value = 'Patients must use biometric retinal scans and hardware tokens.';
                document.querySelector('.brief-req-edit-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("document.getElementById('analysisResultSection').textContent.includes('Needs Re-verification') && document.getElementById('analysisResultSection').textContent.includes('User Edited') && Boolean(document.querySelector('.brief-confirmed-card__quote'))"), "material requirement edit flagged for re-verification");
        record("Browser requirement edit preserves original quote and flags material edit for re-verification", true);

        // 4b3. Individual question copy button confirmation
        await cdp.evaluate("document.querySelector('.brief-copy-question-btn').click()");
        await waitFor(() => cdp.evaluate("!document.querySelector('.brief-questions-status').hidden"), "question copy confirmation visible");
        record("Browser individual clarification question copy shows confirmation", true);

        // 4c. Interactive Checklist: mark task completed -> verify 100% + All-done banner -> add manual task -> filter
        await cdp.evaluate("document.querySelector('.brief-checklist-toggle-btn').click()");
        await waitFor(() => cdp.evaluate("document.querySelector('.brief-checklist-progress__pct')?.textContent === '100% Complete' && Boolean(document.querySelector('.brief-checklist-all-done'))"), "checklist completion updated to 100% with completion banner");
        await cdp.evaluate("document.querySelector('.brief-checklist-add-btn').click()");
        await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.brief-checklist-add-form'))"), "add task form open");
        await cdp.evaluate(`
            (() => {
                document.querySelector('.brief-checklist-add-form input[type="text"]').value = 'Verify clinic phone hours';
                document.querySelector('.brief-checklist-add-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("document.querySelectorAll('.brief-checklist__item').length === 2 && document.querySelector('.brief-checklist-progress__pct')?.textContent === '50% Complete'"), "manual checklist task added and progress updated to 50%");

        // Filter by status = completed -> shows 1 item, progress still 50%
        await cdp.evaluate(`
            (() => {
                const sel = document.querySelector('.brief-checklist-filter-status');
                sel.value = 'completed';
                sel.dispatchEvent(new Event('change', { bubbles: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("document.querySelectorAll('.brief-checklist__item').length === 1 && document.querySelector('.brief-checklist-progress__pct')?.textContent === '50% Complete'"), "checklist status filter works while preserving total progress");
        await cdp.evaluate("document.querySelector('.brief-checklist-reset-filters').click()");
        await waitFor(() => cdp.evaluate("document.querySelectorAll('.brief-checklist__item').length === 2"), "checklist filters reset cleanly");
        record("Browser interactive Checklist status toggle, manual add, progress tracking, and filters work cleanly", true);

        // 5. Export PDF button in live browser -> verify zero inline export errors
        await cdp.evaluate("document.querySelector('.brief-export-pdf-btn').click()");
        await new Promise((r) => setTimeout(r, 300));
        const exportErrHidden = await cdp.evaluate("document.querySelector('.brief-export-status').hidden");
        assert.equal(exportErrHidden, true, "PDF export succeeded cleanly in browser");
        record("Browser PDF export button executes cleanly with zero errors", true);

        // 5b. Inline chat sidebar rename (accessible form, no window.prompt) & failed submission draft/button recovery
        await cdp.evaluate("document.querySelector('.rename-chat-btn').click()");
        await waitFor(() => cdp.evaluate("Boolean(document.querySelector('.chat-rename-form'))"), "inline chat rename form opens");
        await cdp.evaluate(`
            (() => {
                document.querySelector('.chat-rename-input').value = 'Renamed Northstar Dental Thread';
                document.querySelector('.chat-rename-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("document.querySelector('.chat-history-select')?.textContent?.includes('Renamed Northstar Dental Thread')"), "inline chat rename persisted cleanly");

        forceAiFailure = true;
        await cdp.evaluate("document.getElementById('newChatBtn').click()");
        await cdp.evaluate(`
            (() => {
                document.getElementById('conversation').value = 'Preserved draft during AI outage retry test.';
                document.getElementById('sendButton').click();
            })()
        `);
        await waitFor(() => cdp.evaluate("!document.getElementById('sendButton').disabled && document.getElementById('analysisProgressBox').hidden && document.getElementById('analyseMessage').textContent.length > 0 && document.getElementById('conversation').value === 'Preserved draft during AI outage retry test.'"), "failed analysis preserves draft and restores button state cleanly");
        forceAiFailure = false;
        record("Browser inline chat rename + failed submission preserves user input and restores button states", true);

        // 6. Navigate to history.html and open saved analysis detail
        await cdp.send("Page.navigate", { url: `${baseUrl}/history.html` });
        await waitFor(() => cdp.evaluate("document.querySelectorAll('.history-card').length === 1"), "history list loaded");
        await cdp.evaluate("document.querySelector('.view-history-btn').click()");
        await waitFor(() => cdp.evaluate("!document.getElementById('historyDetailSection').hidden"), "history detail report rendered");
        record("Browser History page loads saved analysis & opens full report view", true);

        // 7. Navigate to profile.html, edit profile details, save, reload, and verify saved values persist cleanly
        await cdp.send("Page.navigate", { url: `${baseUrl}/profile.html` });
        await waitFor(() => cdp.evaluate("Boolean(document.getElementById('editProfileBtn')) && !document.getElementById('editProfileBtn').hidden"), "profile loaded with edit button");
        await cdp.evaluate("document.getElementById('editProfileBtn').click()");
        await waitFor(() => cdp.evaluate("!document.getElementById('profileEditForm').hidden"), "profile edit form open");
        await cdp.evaluate(`
            (() => {
                document.getElementById('profileEditName').value = 'Smoke Edited User';
                document.getElementById('profileEditCollege').value = 'Monarch Institute';
                document.getElementById('profileEditForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
            })()
        `);
        await waitFor(() => cdp.evaluate("document.getElementById('profileEditForm').hidden && document.getElementById('profileDetails').textContent.includes('Smoke Edited User') && document.getElementById('profileDetails').textContent.includes('Monarch Institute')"), "profile saved and rendered");
        await cdp.send("Page.reload", {});
        await new Promise((r) => setTimeout(r, 250));
        await waitFor(() => cdp.evaluate("document.getElementById('profileDetails').textContent.includes('Smoke Edited User') && document.getElementById('profileDetails').textContent.includes('Monarch Institute')"), "updated profile persists across reload");
        record("Browser Profile view, edit, save, and reload persistence work cleanly", true);

        console.log(`\nALL ${results.length} BROWSER SMOKE CHECKS PASSED.`);
    } finally {
        cdp?.close();
        try { browserProc.kill(); } catch (_err) {}
        server.closeAllConnections?.();
        await new Promise((r) => server.close(r));
        try { db.close(); } catch (_err) {}
        for (const suffix of ["", "-shm", "-wal"]) {
            const f = `${process.env.DATABASE_URL}${suffix}`;
            if (fs.existsSync(f)) try { fs.unlinkSync(f); } catch (_err) {}
        }
        try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch (_err) {}
    }
}

main().catch((err) => {
    console.error("Browser smoke test failed:", err);
    process.exitCode = 1;
});
