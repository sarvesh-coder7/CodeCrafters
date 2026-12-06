const { z } = require("zod");
const { supabase, supabaseAdmin } = require("../config/supabase");
const env = require("../config/env");
const { COOKIE_NAME } = require("../middleware/auth.middleware");
const { sendSuccess, sendError } = require("../utils/response");

const registerSchema = z.object({
    name: z.string().trim().min(1, "Full name is required.").max(80),
    email: z.string().trim().email("Please enter a valid email address.").toLowerCase(),
    password: z
        .string()
        .min(8, "Password must contain at least 8 characters.")
        .max(128)
        .regex(/^(?=.*[A-Za-z])(?=.*\d).+$/, "Password must include at least one letter and one number."),
    phone: z
        .string()
        .trim()
        .min(7, "Please enter a valid phone number.")
        .max(30, "Phone number is too long.")
        .regex(/^[+\d\s().-]+$/, "Please enter a valid phone number.")
        .optional()
        .or(z.literal("")),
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

function formatSupabaseUser(user) {
    const meta = user.user_metadata || {};
    return {
        id: user.id,
        name: meta.full_name || meta.name || "",
        email: user.email || "",
        phone: meta.phone || "",
        dob: meta.dob || "",
        gender: meta.gender || "",
        college: meta.college || "",
        department: meta.department || "",
        year: meta.year || "",
        address: meta.address || "",
        photo: meta.photo || "",
        createdAt: user.created_at
    };
}

function setAuthCookie(res, accessToken) {
    res.cookie(COOKIE_NAME, accessToken, {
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

        const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
            email: data.email,
            password: data.password,
            email_confirm: true,
            user_metadata: {
                full_name: data.name,
                phone: data.phone || "",
                dob: data.dob,
                gender: data.gender,
                college: data.college,
                department: data.department,
                year: data.year,
                address: data.address,
                photo: data.photo
            }
        });

        if (createError) {
            const msg = createError.message || "Registration failed.";
            if (msg.toLowerCase().includes("already") || createError.status === 422) {
                return res.status(409).json({
                    success: false,
                    error: "An account with this email already exists."
                });
            }
            return res.status(400).json({
                success: false,
                error: msg
            });
        }

        // Sync profile to public.profiles table in Supabase
        try {
            const { error: profileError } = await supabaseAdmin.from("profiles").upsert({
                id: created.user.id,
                full_name: data.name,
                phone: data.phone || ""
            });
            if (profileError) {
                console.warn("[supabase] Profile sync warning:", profileError.message);
            }
        } catch (profileErr) {
            console.warn("[supabase] Profile sync failed:", profileErr.message);
        }

        // Sign in using anon client to obtain a valid Supabase session token
        const { data: sessionData, error: signInError } = await supabase.auth.signInWithPassword({
            email: data.email,
            password: data.password
        });

        if (!signInError && sessionData?.session?.access_token) {
            setAuthCookie(res, sessionData.session.access_token);
        }

        const formattedUser = formatSupabaseUser(created.user);
        return sendSuccess(res, {
            status: 201,
            message: "Account created successfully",
            data: {
                user: formattedUser,
                accessToken: sessionData?.session?.access_token || null
            },
            extra: {
                user: formattedUser
            }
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

        const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password
        });

        if (error || !data?.user || !data?.session) {
            return sendError(res, {
                status: 401,
                message: "Invalid email or password.",
                code: "INVALID_CREDENTIALS"
            });
        }

        setAuthCookie(res, data.session.access_token);

        const formattedUser = formatSupabaseUser(data.user);
        return sendSuccess(res, {
            message: "Login successful.",
            data: {
                user: formattedUser,
                accessToken: data.session.access_token
            },
            extra: {
                user: formattedUser
            }
        });
    } catch (err) {
        next(err);
    }
}

function me(req, res) {
    const formattedUser = formatSupabaseUser(req.supabaseUser);
    return sendSuccess(res, {
        message: "Authenticated user retrieved.",
        data: { user: formattedUser },
        extra: { user: formattedUser }
    });
}

function logout(_req, res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        sameSite: "lax",
        secure: env.nodeEnv === "production",
        path: "/"
    });

    return sendSuccess(res, {
        message: "Logged out successfully."
    });
}

module.exports = {
    register,
    login,
    me,
    logout
};
