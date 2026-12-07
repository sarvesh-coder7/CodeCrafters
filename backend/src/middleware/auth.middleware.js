const { supabase } = require("../config/supabase");

const COOKIE_NAME = "briefready_token";

async function authenticate(req, res, next) {
    let token = req.cookies && req.cookies[COOKIE_NAME];

    if (!token && req.headers.authorization && req.headers.authorization.startsWith("Bearer ")) {
        token = req.headers.authorization.slice(7).trim();
    }

    if (!token) {
        return res.status(401).json({
            success: false,
            error: "Authentication required. Please log in."
        });
    }

    try {
        const { data, error } = await supabase.auth.getUser(token);

        if (error || !data?.user) {
            return res.status(401).json({
                success: false,
                error: "Invalid or expired session. Please log in again."
            });
        }

        const meta = data.user.user_metadata || {};
        req.accessToken = token;
        req.supabaseUser = data.user;
        req.user = {
            id: data.user.id,
            full_name: meta.full_name || meta.name || "",
            email: data.user.email || "",
            phone: meta.phone || ""
        };
        next();
    } catch (_err) {
        return res.status(401).json({
            success: false,
            error: "Invalid or expired session. Please log in again."
        });
    }
}

module.exports = {
    COOKIE_NAME,
    authenticate
};
