const { z } = require("zod");
const { supabase, supabaseAdmin } = require("../config/supabase");
const env = require("../config/env");
const { COOKIE_NAME } = require("../middleware/auth.middleware");
const { sendSuccess, sendError } = require("../utils/response");
const otpService = require("../services/otpService");
const emailService = require("../services/emailService");
const logger = require("../utils/logger");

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
});

const loginSchema = z.object({
    email: z.string().trim().email("Please enter a valid email address.").toLowerCase(),
    password: z.string().min(1, "Password is required.")
});

const verifyOtpSchema = z.object({
    challengeId: z.string().trim().uuid("Invalid verification session."),
    email: z.string().trim().email("Please enter a valid email address.").toLowerCase(),
    otp: z.string().trim().regex(/^\d{6}$/, "Please enter a valid 6-digit verification code.")
});

const resendOtpSchema = z.object({
    challengeId: z.string().trim().uuid("Invalid verification session."),
    email: z.string().trim().email("Please enter a valid email address.").toLowerCase()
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

function isHttpsRequest(req) {
    return Boolean(req?.secure || req?.headers?.["x-forwarded-proto"] === "https");
}

function setAuthCookie(req, res, accessToken) {
    res.cookie(COOKIE_NAME, accessToken, {
        httpOnly: true,
        sameSite: "lax",
        secure: isHttpsRequest(req),
        maxAge: 7 * 24 * 60 * 60 * 1000,
        path: "/"
    });
}

async function findSupabaseUserByEmail(email) {
    const normalized = String(email || "").trim().toLowerCase();
    let page = 1;
    const perPage = 200;

    while (page <= 10) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
        if (error || !data || !Array.isArray(data.users)) {
            return null;
        }
        const match = data.users.find((u) => String(u.email || "").toLowerCase() === normalized);
        if (match) return match;
        if (data.users.length < perPage) break;
        page += 1;
    }

    return null;
}

function isUserEmailVerified(user) {
    if (!user) return false;
    return Boolean(user.email_confirmed_at) && user.user_metadata?.otp_verified !== false;
}

async function register(req, res, next) {
    try {
        const body = {
            ...req.body,
            name: req.body.name || req.body.fullName
        };

        const parsed = registerSchema.safeParse(body);
        if (!parsed.success) {
            return sendError(res, {
                status: 400,
                message: parsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const data = parsed.data;
        const existingUser = await findSupabaseUserByEmail(data.email);

        if (existingUser && isUserEmailVerified(existingUser)) {
            return sendError(res, {
                status: 409,
                message: "An account with this email already exists.",
                code: "EMAIL_ALREADY_REGISTERED"
            });
        }

        let targetUser = existingUser;
        let createdNewUser = false;

        if (existingUser) {
            const { data: updated, error: updateErr } = await supabaseAdmin.auth.admin.updateUserById(existingUser.id, {
                password: data.password,
                email_confirm: false,
                user_metadata: {
                    ...(existingUser.user_metadata || {}),
                    full_name: data.name,
                    phone: data.phone,
                    otp_verified: false
                }
            });
            if (updateErr || !updated?.user) {
                return sendError(res, {
                    status: 400,
                    message: updateErr?.message || "Unable to prepare registration.",
                    code: "REGISTRATION_FAILED"
                });
            }
            targetUser = updated.user;
        } else {
            const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
                email: data.email,
                password: data.password,
                email_confirm: false,
                user_metadata: {
                    full_name: data.name,
                    phone: data.phone,
                    otp_verified: false
                }
            });

            if (createError || !created?.user) {
                const msg = createError?.message || "Registration failed.";
                if (msg.toLowerCase().includes("already") || createError?.status === 422) {
                    return sendError(res, {
                        status: 409,
                        message: "An account with this email already exists.",
                        code: "EMAIL_ALREADY_REGISTERED"
                    });
                }
                return sendError(res, {
                    status: 400,
                    message: msg,
                    code: "REGISTRATION_FAILED"
                });
            }

            targetUser = created.user;
            createdNewUser = true;
        }

        const challenge = otpService.createChallenge({
            userId: targetUser.id,
            email: data.email,
            purpose: "registration",
            sealedSession: otpService.sealSessionToken(data.password)
        });

        try {
            await emailService.sendOtpEmail({
                to: data.email,
                otp: challenge.otp,
                purpose: "registration",
                fullName: data.name,
                expiryMinutes: Math.max(1, Math.round(otpService.OTP_EXPIRY_MS / 60000))
            });
        } catch (emailErr) {
            otpService.invalidateChallenge(challenge.challengeId);
            if (createdNewUser) {
                await supabaseAdmin.auth.admin.deleteUser(targetUser.id).catch(() => {});
            }
            throw emailErr;
        }

        return sendSuccess(res, {
            status: 201,
            message: "We've sent a 6-digit verification code to your email address.",
            data: {
                requiresOtp: true,
                challengeId: challenge.challengeId,
                email: data.email,
                expiresInSeconds: challenge.expiresInSeconds,
                resendCooldownSeconds: challenge.resendCooldownSeconds
            },
            extra: {
                requiresOtp: true
            }
        });
    } catch (err) {
        next(err);
    }
}

async function verifyRegistrationOtp(req, res, next) {
    try {
        const parsed = verifyOtpSchema.safeParse(req.body);
        if (!parsed.success) {
            return sendError(res, {
                status: 400,
                message: parsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const { challengeId, email, otp } = parsed.data;
        const verified = otpService.verifyChallenge({
            challengeId,
            email,
            purpose: "registration",
            otp
        });

        const { data: userRes, error: fetchErr } = await supabaseAdmin.auth.admin.getUserById(verified.userId);
        if (fetchErr || !userRes?.user) {
            return sendError(res, {
                status: 404,
                message: "Pending registration account not found.",
                code: "ACCOUNT_NOT_FOUND"
            });
        }

        const meta = userRes.user.user_metadata || {};
        const { data: updated, error: confirmErr } = await supabaseAdmin.auth.admin.updateUserById(verified.userId, {
            email_confirm: true,
            user_metadata: {
                ...meta,
                otp_verified: true
            }
        });

        if (confirmErr || !updated?.user) {
            return sendError(res, {
                status: 500,
                message: "Unable to complete account verification. Please try again.",
                code: "VERIFICATION_FAILED"
            });
        }

        try {
            const { error: profileError } = await supabaseAdmin.from("profiles").upsert({
                id: updated.user.id,
                full_name: meta.full_name || "",
                phone: meta.phone || ""
            });
            if (profileError) {
                logger.warn("[supabase] Profile sync warning", profileError.message);
            }
        } catch (profileErr) {
            logger.warn("[supabase] Profile sync failed", profileErr.message);
        }

        let accessToken = null;
        if (verified.sealedSession) {
            try {
                const pendingPassword = otpService.unsealSessionToken(verified.sealedSession);
                const { data: sessionData, error: signInErr } = await supabase.auth.signInWithPassword({
                    email,
                    password: pendingPassword
                });
                if (!signInErr && sessionData?.session?.access_token) {
                    accessToken = sessionData.session.access_token;
                    setAuthCookie(req, res, accessToken);
                }
            } catch (signInCatchErr) {
                logger.warn("[auth] Post-registration auto-login warning", signInCatchErr.message);
            }
        }

        const formattedUser = formatSupabaseUser(updated.user);
        return sendSuccess(res, {
            status: 200,
            message: "Your account has been created successfully!",
            data: {
                user: formattedUser,
                accessToken
            },
            extra: {
                user: formattedUser
            }
        });
    } catch (err) {
        next(err);
    }
}

async function resendRegistrationOtp(req, res, next) {
    try {
        const parsed = resendOtpSchema.safeParse(req.body);
        if (!parsed.success) {
            return sendError(res, {
                status: 400,
                message: parsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const { challengeId, email } = parsed.data;
        const challenge = otpService.resendChallenge({
            challengeId,
            email,
            purpose: "registration"
        });

        const user = await findSupabaseUserByEmail(email);
        const fullName = user?.user_metadata?.full_name || "";

        try {
            await emailService.sendOtpEmail({
                to: email,
                otp: challenge.otp,
                purpose: "registration",
                fullName,
                isResend: true,
                expiryMinutes: Math.max(1, Math.round(otpService.OTP_EXPIRY_MS / 60000))
            });
        } catch (emailErr) {
            otpService.invalidateChallenge(challenge.challengeId);
            throw emailErr;
        }

        return sendSuccess(res, {
            message: "A new 6-digit verification code has been sent to your email address.",
            data: {
                challengeId: challenge.challengeId,
                email,
                expiresInSeconds: challenge.expiresInSeconds,
                resendCooldownSeconds: challenge.resendCooldownSeconds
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
            return sendError(res, {
                status: 400,
                message: parsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const { email, password } = parsed.data;

        const { data, error } = await supabase.auth.signInWithPassword({
            email,
            password
        });

        if (error || !data?.user || !data?.session || !isUserEmailVerified(data.user)) {
            return sendError(res, {
                status: 401,
                message: "Invalid email or password, or email not yet verified.",
                code: "INVALID_CREDENTIALS"
            });
        }

        const sealedSession = otpService.sealSessionToken(data.session.access_token);
        const challenge = otpService.createChallenge({
            userId: data.user.id,
            email,
            purpose: "login",
            sealedSession
        });

        try {
            await emailService.sendOtpEmail({
                to: email,
                otp: challenge.otp,
                purpose: "login",
                fullName: data.user.user_metadata?.full_name || "",
                expiryMinutes: Math.max(1, Math.round(otpService.OTP_EXPIRY_MS / 60000))
            });
        } catch (emailErr) {
            otpService.invalidateChallenge(challenge.challengeId);
            throw emailErr;
        }

        return sendSuccess(res, {
            message: "We've sent a 6-digit login verification code to your registered email.",
            data: {
                requiresOtp: true,
                challengeId: challenge.challengeId,
                email,
                expiresInSeconds: challenge.expiresInSeconds,
                resendCooldownSeconds: challenge.resendCooldownSeconds
            },
            extra: {
                requiresOtp: true
            }
        });
    } catch (err) {
        next(err);
    }
}

async function verifyLoginOtp(req, res, next) {
    try {
        const parsed = verifyOtpSchema.safeParse(req.body);
        if (!parsed.success) {
            return sendError(res, {
                status: 400,
                message: parsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const { challengeId, email, otp } = parsed.data;
        const verified = otpService.verifyChallenge({
            challengeId,
            email,
            purpose: "login",
            otp
        });

        const accessToken = otpService.unsealSessionToken(verified.sealedSession);
        const { data, error } = await supabase.auth.getUser(accessToken);

        if (error || !data?.user) {
            return sendError(res, {
                status: 401,
                message: "Login session expired. Please sign in again.",
                code: "SESSION_EXPIRED"
            });
        }

        setAuthCookie(req, res, accessToken);

        const formattedUser = formatSupabaseUser(data.user);
        return sendSuccess(res, {
            message: "Login successful.",
            data: {
                user: formattedUser,
                accessToken
            },
            extra: {
                user: formattedUser
            }
        });
    } catch (err) {
        next(err);
    }
}

async function resendLoginOtp(req, res, next) {
    try {
        const parsed = resendOtpSchema.safeParse(req.body);
        if (!parsed.success) {
            return sendError(res, {
                status: 400,
                message: parsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const { challengeId, email } = parsed.data;
        const challenge = otpService.resendChallenge({
            challengeId,
            email,
            purpose: "login"
        });

        const user = await findSupabaseUserByEmail(email);
        const fullName = user?.user_metadata?.full_name || "";

        try {
            await emailService.sendOtpEmail({
                to: email,
                otp: challenge.otp,
                purpose: "login",
                fullName,
                isResend: true,
                expiryMinutes: Math.max(1, Math.round(otpService.OTP_EXPIRY_MS / 60000))
            });
        } catch (emailErr) {
            otpService.invalidateChallenge(challenge.challengeId);
            throw emailErr;
        }

        return sendSuccess(res, {
            message: "A new 6-digit login verification code has been sent to your registered email.",
            data: {
                challengeId: challenge.challengeId,
                email,
                expiresInSeconds: challenge.expiresInSeconds,
                resendCooldownSeconds: challenge.resendCooldownSeconds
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

function logout(req, res) {
    res.clearCookie(COOKIE_NAME, {
        httpOnly: true,
        sameSite: "lax",
        secure: isHttpsRequest(req),
        path: "/"
    });

    return sendSuccess(res, {
        message: "Logged out successfully."
    });
}

module.exports = {
    register,
    verifyRegistrationOtp,
    resendRegistrationOtp,
    login,
    verifyLoginOtp,
    resendLoginOtp,
    me,
    logout
};
