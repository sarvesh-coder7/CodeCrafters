const jwt = require("jsonwebtoken");
const env = require("../config/env");
const db = require("../config/database");

const COOKIE_NAME = "briefready_token";

function authenticate(req, res, next) {
    const token = req.cookies && req.cookies[COOKIE_NAME];

    if (!token) {
        return res.status(401).json({
            success: false,
            error: "Authentication required. Please log in."
        });
    }

    try {
        const payload = jwt.verify(token, env.jwtSecret);
        const user = db.prepare(`
            SELECT id, full_name, email, phone, dob, gender, college, department, year, address, photo, created_at
            FROM users
            WHERE id = ?
        `).get(payload.userId);

        if (!user) {
            return res.status(401).json({
                success: false,
                error: "Session is invalid or user no longer exists."
            });
        }

        req.user = user;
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
