const crypto = require("crypto");
const db = require("../config/database");
const env = require("../config/env");

const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
const MAX_OTP_ATTEMPTS = 5;
const HOURLY_WINDOW_MS = 60 * 60 * 1000;
const HOURLY_SEND_LIMIT = 10;

function getEncryptionKey() {
    const secret = env.supabase.secretKey || env.smtp.password || "briefready-local-dev-key";
    return crypto.createHash("sha256").update(secret).digest();
}

function sealSessionToken(token) {
    if (!token) return "";
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv);
    const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString("hex")}:${tag.toString("hex")}:${encrypted.toString("hex")}`;
}

function unsealSessionToken(sealed) {
    if (!sealed) return "";
    const parts = sealed.split(":");
    if (parts.length !== 3) {
        throw new Error("Invalid sealed login challenge.");
    }
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv("aes-256-gcm", getEncryptionKey(), Buffer.from(ivHex, "hex"));
    decipher.setAuthTag(Buffer.from(tagHex, "hex"));
    const decrypted = Buffer.concat([decipher.update(Buffer.from(dataHex, "hex")), decipher.final()]);
    return decrypted.toString("utf8");
}

function generateSixDigitOtp() {
    return crypto.randomInt(100000, 1000000).toString();
}

function hashOtp(otp, salt) {
    return crypto.scryptSync(otp, salt, 32).toString("hex");
}

function verifyOtpHash(otp, salt, expectedHashHex) {
    const candidate = Buffer.from(hashOtp(otp, salt), "hex");
    const expected = Buffer.from(expectedHashHex, "hex");
    if (candidate.length !== expected.length) return false;
    return crypto.timingSafeEqual(candidate, expected);
}

function enforceHourlyLimit(email, purpose, now) {
    const row = db.prepare(`
        SELECT COUNT(*) AS cnt
        FROM otp_challenges
        WHERE email = ? AND purpose = ? AND created_at >= ?
    `).get(email, purpose, now - HOURLY_WINDOW_MS);

    if (row && row.cnt >= HOURLY_SEND_LIMIT) {
        const err = new Error("Too many verification codes requested. Please try again later.");
        err.statusCode = 429;
        throw err;
    }
}

function createChallenge({ userId, email, purpose, sealedSession = "" }) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const now = Date.now();

    enforceHourlyLimit(normalizedEmail, purpose, now);

    // Invalidate all previous active OTPs for this email + purpose
    db.prepare(`
        UPDATE otp_challenges
        SET invalidated = 1
        WHERE email = ? AND purpose = ? AND consumed_at IS NULL AND invalidated = 0
    `).run(normalizedEmail, purpose);

    const challengeId = crypto.randomUUID();
    const otp = generateSixDigitOtp();
    const salt = crypto.randomBytes(16).toString("hex");
    const otpHash = hashOtp(otp, salt);
    const expiresAt = now + OTP_EXPIRY_MS;

    db.prepare(`
        INSERT INTO otp_challenges (
            id, user_id, email, purpose, otp_salt, otp_hash,
            attempts, max_attempts, expires_at, last_sent_at, sealed_session,
            invalidated, consumed_at, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, 0, NULL, ?)
    `).run(
        challengeId,
        userId,
        normalizedEmail,
        purpose,
        salt,
        otpHash,
        MAX_OTP_ATTEMPTS,
        expiresAt,
        now,
        sealedSession,
        now
    );

    return {
        challengeId,
        otp,
        expiresAt,
        expiresInSeconds: Math.floor(OTP_EXPIRY_MS / 1000),
        resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000)
    };
}

function verifyChallenge({ challengeId, email, purpose, otp }) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const cleanOtp = String(otp || "").trim();

    if (!/^\d{6}$/.test(cleanOtp)) {
        const err = new Error("Please enter a valid 6-digit verification code.");
        err.statusCode = 400;
        throw err;
    }

    const row = db.prepare(`
        SELECT *
        FROM otp_challenges
        WHERE id = ? AND email = ? AND purpose = ?
    `).get(challengeId, normalizedEmail, purpose);

    if (!row || row.consumed_at !== null || row.invalidated === 1) {
        const err = new Error("Invalid or expired verification session. Please request a new code.");
        err.statusCode = 400;
        throw err;
    }

    const now = Date.now();
    if (now > row.expires_at) {
        db.prepare(`UPDATE otp_challenges SET invalidated = 1 WHERE id = ?`).run(row.id);
        const err = new Error("Verification code has expired. Please request a new code.");
        err.statusCode = 400;
        throw err;
    }

    if (row.attempts >= row.max_attempts) {
        db.prepare(`UPDATE otp_challenges SET invalidated = 1 WHERE id = ?`).run(row.id);
        const err = new Error("Maximum verification attempts exceeded. Please request a new code.");
        err.statusCode = 429;
        throw err;
    }

    const valid = verifyOtpHash(cleanOtp, row.otp_salt, row.otp_hash);
    if (!valid) {
        const nextAttempts = row.attempts + 1;
        const shouldInvalidate = nextAttempts >= row.max_attempts ? 1 : 0;
        db.prepare(`
            UPDATE otp_challenges
            SET attempts = ?, invalidated = ?
            WHERE id = ?
        `).run(nextAttempts, shouldInvalidate, row.id);

        if (shouldInvalidate) {
            const err = new Error("Too many incorrect attempts. Please request a new verification code.");
            err.statusCode = 429;
            throw err;
        }

        const remaining = row.max_attempts - nextAttempts;
        const err = new Error(`Invalid verification code. ${remaining} attempt${remaining === 1 ? "" : "s"} remaining.`);
        err.statusCode = 400;
        throw err;
    }

    // Mark single-use challenge as consumed and clear any sealed payload
    db.prepare(`
        UPDATE otp_challenges
        SET consumed_at = ?, invalidated = 1, sealed_session = ''
        WHERE id = ?
    `).run(now, row.id);

    return {
        userId: row.user_id,
        email: row.email,
        sealedSession: row.sealed_session || ""
    };
}

function resendChallenge({ challengeId, email, purpose }) {
    const normalizedEmail = String(email || "").trim().toLowerCase();
    const existing = db.prepare(`
        SELECT *
        FROM otp_challenges
        WHERE id = ? AND email = ? AND purpose = ?
    `).get(challengeId, normalizedEmail, purpose);

    if (!existing || existing.consumed_at !== null) {
        const err = new Error("Verification session not found. Please start again.");
        err.statusCode = 400;
        throw err;
    }

    const now = Date.now();
    const elapsedMs = now - existing.last_sent_at;
    if (elapsedMs < RESEND_COOLDOWN_MS) {
        const waitSeconds = Math.ceil((RESEND_COOLDOWN_MS - elapsedMs) / 1000);
        const err = new Error(`Please wait ${waitSeconds} second${waitSeconds === 1 ? "" : "s"} before requesting a new code.`);
        err.statusCode = 429;
        throw err;
    }

    return createChallenge({
        userId: existing.user_id,
        email: normalizedEmail,
        purpose,
        sealedSession: existing.sealed_session || ""
    });
}

function invalidateChallenge(challengeId) {
    if (!challengeId) return;
    db.prepare(`UPDATE otp_challenges SET invalidated = 1 WHERE id = ?`).run(challengeId);
}

module.exports = {
    OTP_EXPIRY_MS,
    RESEND_COOLDOWN_MS,
    MAX_OTP_ATTEMPTS,
    sealSessionToken,
    unsealSessionToken,
    createChallenge,
    verifyChallenge,
    resendChallenge,
    invalidateChallenge
};
