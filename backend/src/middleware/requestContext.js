const crypto = require("crypto");
const logger = require("../utils/logger");

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{4,64}$/;

function resolveRequestId(req) {
    const incoming = typeof req.get === "function" ? String(req.get("x-request-id") || "").trim() : "";
    if (incoming && SAFE_REQUEST_ID_PATTERN.test(incoming)) {
        return incoming;
    }
    return crypto.randomUUID();
}

function getPrivacySafeUserRef(user) {
    if (!user || !user.id) return "anonymous";
    const hash = crypto.createHash("sha256").update(String(user.id)).digest("hex").slice(0, 12);
    return user.isDemo ? `demo:${hash}` : `usr:${hash}`;
}

function inferOperationName(req) {
    if (req.telemetry && req.telemetry.operation) {
        return req.telemetry.operation;
    }
    const cleanPath = String(req.originalUrl || req.path || "").split("?")[0].replace(/\/[0-9a-f-]{8,}/gi, "/:id");
    return `${req.method} ${cleanPath || "/"}`;
}

function requestContextMiddleware(req, res, next) {
    const requestId = resolveRequestId(req);
    const startedAt = Date.now();
    req.requestId = requestId;
    req.telemetry = {};
    res.setHeader("X-Request-Id", requestId);

    if (String(req.path || "").startsWith("/api")) {
        res.on("finish", () => {
            const durationMs = Date.now() - startedAt;
            const statusCode = res.statusCode;
            const outcome = req.telemetry.outcome || (
                statusCode >= 500
                    ? "error"
                    : (statusCode >= 400 ? "rejected" : "success")
            );

            const meta = {
                requestId,
                userRef: getPrivacySafeUserRef(req.user),
                operation: inferOperationName(req),
                durationMs,
                statusCode,
                outcome
            };

            if (req.telemetry.provider) meta.provider = req.telemetry.provider;
            if (req.telemetry.usedFallback !== undefined) meta.usedFallback = Boolean(req.telemetry.usedFallback);
            if (req.telemetry.errorCode) meta.errorCode = req.telemetry.errorCode;

            if (statusCode >= 500) {
                logger.error("[api-telemetry]", meta);
            } else if (statusCode >= 400) {
                logger.warn("[api-telemetry]", meta);
            } else {
                logger.info("[api-telemetry]", meta);
            }
        });
    }

    next();
}

module.exports = {
    resolveRequestId,
    getPrivacySafeUserRef,
    requestContextMiddleware
};
