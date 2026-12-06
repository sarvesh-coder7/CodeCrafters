const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { z } = require("zod");
const db = require("../config/database");
const env = require("../config/env");
const { COOKIE_NAME } = require("../middleware/auth.middleware");

const registerSchema = z.object({
    name: z.string().trim().min(1, "Full name is required.").max(80),
    email: z.string().trim().email("Please enter a valid email address.").toLowerCase(),
    password: z.string().min(8, "Password must contain at least 8 characters.").max(128),
    phone: z.string().trim().max(30).optional().default(""),
    dob: z.string().trim().max(30).optional().default(""),
    gender: z.string().trim().max(30).optional().default(""),
    college: z.string().trim().max(120).optional().default(""),
    department: z.string().trim().max(120).optional().default(""),
    year: z.string().trim().max(60).optional().default(""),
    address: z.string().trim().max(500).optional().default(""),
    photo: z.string().max(750000, "Profile photo is too large.").optional().default("")
});

const loginSchema = z.object({
    email: z.string().trim().email("Please enter a valid email address.").toLowerCase(),
    password: z.string().min(1, "Password is required.")
});

function formatUser(row) {
    return {
        id: row.id,
        name: row.full_name,
        email: row.email,
        phone: row.phone || "",
        dob: row.dob || "",
        gender: row.gender || "",
        college: row.college || "",
        department: row.department || "",
        year: row.year || "",
        address: row.address || "",
        photo: row.photo || "",
        createdAt: row.created_at
    };
}

function setAuthCookie(res, userId) {
    const token = jwt.sign({ userId }, env.jwtSecret, { expiresIn: "7d" });
    res.cookie(COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: "lax",
        secure: env.nodeEnv === "production",
        maxAge: 7 * 24 * 60 * 60 * 1000,
        path: "/"
    });
}

async function register(req, res, next) {
    try {
        const body = {
            ...req.body,
            name: req.body.name || req.body.fullName
        };

        const parsed = registerSchema.safeParse(body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                error: parsed.error.errors[0].message
            });
        }

        const data = parsed.data;
        const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(data.email);
        if (existing) {
            return res.status(409).json({
                success: false,
                error: "An account with this email already exists."
            });
        }

        const passwordHash = await bcrypt.hash(data.password, 12);

        const result = db.prepare(`
            INSERT INTO users (full_name, email, phone, dob, gender, college, department, year, address, photo, password_hash)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
            data.name,
            data.email,
            data.phone,
            data.dob,
            data.gender,
            data.college,
            data.department,
            data.year,
            data.address,
            data.photo,
            passwordHash
        );

        const user = db.prepare(`
            SELECT id, full_name, email, phone, dob, gender, college, department, year, address, photo, created_at
            FROM users WHERE id = ?
        `).get(result.lastInsertRowid);

        setAuthCookie(res, user.id);

        return res.status(201).json({
            success: true,
            user: formatUser(user)
        });
    } catch (err) {
        next(err);
    }
}

async function login(req, res, next) {
    try {
        const parsed = loginSchema.safeParse(req.body);
        if (!parsed.success) {
            return res.status(400).json({
                success: false,
                error: parsed.error.errors[0].message
            });
        }

        const { email, password } = parsed.data;
        const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
        if (!user) {
            return res.status(401).json({
                success: false,
                error: "Invalid email or password."
            });
        }

        const valid = await bcrypt.compare(password, user.password_hash);
        if (!valid) {
            return res.status(401).json({
                success: false,
                error: "Invalid email or password."
            });
        }

        setAuthCookie(res, user.id);

        return res.json({
            success: true,
            user: formatUser(user)
        });
    } catch (err) {
        next(err);
    }
}

function me(req, res) {
    return res.json({
        success: true,
        user: formatUser(req.user)
    });
}

function logout(_req, res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        sameSite: "lax",
        secure: env.nodeEnv === "production",
        path: "/"
    });
    return res.json({
        success: true,
        message: "Logged out successfully."
    });
}

module.exports = {
    register,
    login,
    me,
    logout
};
