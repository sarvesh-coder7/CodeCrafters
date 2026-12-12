const { supabase } = require("../config/supabase");
const env = require("../config/env");
const otpService = require("../services/otpService");

const COOKIE_NAME = "briefready_token";
const REFRESH_COOKIE_NAME = "briefready_refresh";

function isTrustedDemoAccount(user) {
    if (!user) return false;
    const appMeta = user.app_metadata || {};
    const emailMatches = Boolean(
        env.demo?.enabled &&
        env.demo?.email &&
        String(user.email || "").trim().toLowerCase() === env.demo.email
    );
    return Boolean(appMeta.demo_account === true || appMeta.role === "demo" || emailMatches);
}

function isHttpsRequest(req) {
    return Boolean(req?.secure || req?.headers?.["x-forwarded-proto"] === "https");
}

function getCookieBaseOptions(req) {
    return {
        httpOnly: true,
        sameSite: "lax",
        secure: isHttpsRequest(req),
        path: "/"
    };
}

function setSessionCookies(req, res, session) {
    if (!session || !session.access_token) return;
    const base = getCookieBaseOptions(req);
    const accessMaxAgeMs = Math.max(60, Number(session.expires_in) || 3600) * 1000;

    res.cookie(COOKIE_NAME, session.access_token, {
        ...base,
        maxAge: accessMaxAgeMs
    });

    if (session.refresh_token) {
        const sealedRefresh = otpService.sealSessionToken(session.refresh_token);
        res.cookie(REFRESH_COOKIE_NAME, sealedRefresh, {
            ...base,
            maxAge: 7 * 24 * 60 * 60 * 1000
        });
    }
}

function clearSessionCookies(req, res) {
    const base = getCookieBaseOptions(req);
    res.clearCookie(COOKIE_NAME, base);
    res.clearCookie(REFRESH_COOKIE_NAME, base);
}

function attachAuthenticatedUser(req, user, accessToken) {
    const meta = user.user_metadata || {};
    req.accessToken = accessToken;
    req.supabaseUser = user;
    req.user = {
        id: user.id,
        full_name: meta.full_name || meta.name || "",
        email: user.email || "",
        phone: meta.phone || "",
        isDemo: isTrustedDemoAccount(user)
    };
}

async function authenticate(req, res, next) {
    const bearerHeader = req.headers.authorization && req.headers.authorization.startsWith("Bearer ")
        ? req.headers.authorization.slice(7).trim()
        : "";
    const cookieToken = req.cookies && req.cookies[COOKIE_NAME];
    const sealedRefreshCookie = req.cookies && req.cookies[REFRESH_COOKIE_NAME];
    const token = bearerHeader || cookieToken;

    if (!token && !sealedRefreshCookie) {
        return res.status(401).json({
            success: false,
            error: "Authentication required. Please log in."
        });
    }

    try {
        if (token) {
            const { data, error } = await supabase.auth.getUser(token);
            if (!error && data?.user) {
                attachAuthenticatedUser(req, data.user, token);
                return next();
            }
        }

        // Only attempt HttpOnly refresh rotation when authenticating via cookies (not explicit Bearer failure)
        if (!bearerHeader && sealedRefreshCookie && typeof supabase.auth.refreshSession === "function") {
            const refreshToken = otpService.unsealSessionToken(sealedRefreshCookie);
            if (refreshToken) {
                const { data: refreshed, error: refreshErr } = await supabase.auth.refreshSession({
                    refresh_token: refreshToken
                });
                if (!refreshErr && refreshed?.session?.access_token && refreshed?.user) {
                    setSessionCookies(req, res, refreshed.session);
                    attachAuthenticatedUser(req, refreshed.user, refreshed.session.access_token);
                    return next();
                }
            }
            clearSessionCookies(req, res);
        }

        return res.status(401).json({
            success: false,
            error: "Invalid or expired session. Please log in again."
        });
    } catch (_err) {
        if (!bearerHeader && sealedRefreshCookie) {
            clearSessionCookies(req, res);
        }
        return res.status(401).json({
            success: false,
            error: "Invalid or expired session. Please log in again."
        });
    }
}

module.exports = {
    COOKIE_NAME,
    REFRESH_COOKIE_NAME,
    isHttpsRequest,
    isTrustedDemoAccount,
    setSessionCookies,
    clearSessionCookies,
    authenticate
};
