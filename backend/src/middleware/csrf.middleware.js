const env = require("../config/env");
const { COOKIE_NAME, REFRESH_COOKIE_NAME } = require("./auth.middleware");

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function normalizeOrigin(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return "";
    try {
        return new URL(rawUrl.trim()).origin;
    } catch (_err) {
        return "";
    }
}

function getAllowedOrigins(req) {
    const allowed = new Set(
        (Array.isArray(env.corsOrigin) ? env.corsOrigin : [env.corsOrigin])
            .map(normalizeOrigin)
            .filter(Boolean)
    );

    const host = req.get("host");
    if (host) {
        const proto = req.secure || req.headers["x-forwarded-proto"] === "https" ? "https" : (req.protocol || "http");
        allowed.add(`${proto}://${host}`);
        allowed.add(`https://${host}`);
        allowed.add(`http://${host}`);
    }

    return allowed;
}

function csrfProtection(req, res, next) {
    if (SAFE_METHODS.has(req.method)) {
        return next();
    }

    const hasSessionCookie = Boolean(
        req.cookies && (req.cookies[COOKIE_NAME] || req.cookies[REFRESH_COOKIE_NAME])
    );
    const hasBearerAuth = Boolean(
        req.headers.authorization && req.headers.authorization.startsWith("Bearer ")
    );

    // Bearer-only requests are immune to ambient cookie CSRF; cookie-bearing mutations must pass origin checks
    if (!hasSessionCookie || hasBearerAuth) {
        return next();
    }

    const secFetchSite = String(req.headers["sec-fetch-site"] || "").trim().toLowerCase();
    if (secFetchSite === "cross-site") {
        return res.status(403).json({
            success: false,
            error: "Cross-site state-changing request rejected."
        });
    }

    const originHeader = req.headers.origin;
    const refererHeader = req.headers.referer;
    const allowed = getAllowedOrigins(req);

    if (originHeader) {
        const origin = normalizeOrigin(originHeader);
        if (!origin || !allowed.has(origin)) {
            return res.status(403).json({
                success: false,
                error: "Request origin is not permitted."
            });
        }
        return next();
    }

    if (refererHeader) {
        const refererOrigin = normalizeOrigin(refererHeader);
        if (!refererOrigin || !allowed.has(refererOrigin)) {
            return res.status(403).json({
                success: false,
                error: "Request referer origin is not permitted."
            });
        }
        return next();
    }

    if (env.nodeEnv === "production" && secFetchSite !== "same-origin") {
        return res.status(403).json({
            success: false,
            error: "Missing origin verification header on authenticated request."
        });
    }

    return next();
}

module.exports = {
    csrfProtection
};
