const nodemailer = require("nodemailer");
const env = require("../config/env");
const logger = require("../utils/logger");
const { buildOtpEmail } = require("../templates/otpEmailTemplate");

let cachedTransporter = null;

function isSmtpConfigured() {
    return Boolean(env.smtp.host && env.smtp.user && env.smtp.password);
}

function getTransporter() {
    if (cachedTransporter) return cachedTransporter;

    if (!isSmtpConfigured()) {
        const err = new Error("Email service is not configured. Missing SMTP credentials.");
        err.statusCode = 503;
        throw err;
    }

    cachedTransporter = nodemailer.createTransport({
        host: env.smtp.host,
        port: env.smtp.port,
        secure: env.smtp.secure,
        auth: {
            user: env.smtp.user,
            pass: env.smtp.password
        },
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000
    });

    return cachedTransporter;
}

function setTransporterForTesting(customTransporter) {
    cachedTransporter = customTransporter;
}

async function verifySmtpConnection() {
    if (!isSmtpConfigured()) {
        return {
            connected: false,
            error: "SMTP credentials are not configured."
        };
    }

    try {
        const transporter = getTransporter();
        await transporter.verify();
        return { connected: true };
    } catch (err) {
        logger.warn("[emailService] SMTP verification failed", err.message);
        return {
            connected: false,
            error: "Unable to connect to SMTP mail server."
        };
    }
}

async function sendOtpEmail({ to, otp, purpose, fullName = "", isResend = false, expiryMinutes = 5 }) {
    const transporter = getTransporter();
    const { subject, html, text } = buildOtpEmail({ purpose, otp, fullName, isResend, expiryMinutes });

    const fromAddress = env.smtp.senderEmail || env.smtp.user;
    const fromName = env.smtp.senderName || "BriefReady";

    try {
        const info = await transporter.sendMail({
            from: `"${fromName}" <${fromAddress}>`,
            to,
            subject,
            text,
            html
        });
        logger.info(`[emailService] Sent ${purpose} OTP email`, { messageId: info?.messageId || "sent" });
        return info;
    } catch (err) {
        logger.error(`[emailService] Failed to send ${purpose} OTP email`, err.message);
        const deliveryError = new Error("Unable to send verification email right now. Please try again later.");
        deliveryError.statusCode = 502;
        throw deliveryError;
    }
}

module.exports = {
    isSmtpConfigured,
    verifySmtpConnection,
    sendOtpEmail,
    setTransporterForTesting
};
