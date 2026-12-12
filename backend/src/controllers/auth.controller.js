const crypto = require("crypto");
const { z } = require("zod");
const { supabase, supabaseAdmin } = require("../config/supabase");
const env = require("../config/env");
const {
    COOKIE_NAME,
    isTrustedDemoAccount,
    setSessionCookies,
    clearSessionCookies
} = require("../middleware/auth.middleware");
const { sendSuccess, sendError } = require("../utils/response");
const otpService = require("../services/otpService");
const emailService = require("../services/emailService");
const profileService = require("../services/profileService");
const demoService = require("../services/demoService");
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
        isDemo: isTrustedDemoAccount(user),
        createdAt: user.created_at
    };
}

function isDemoModeReady() {
    return Boolean(env.demo?.enabled && env.demo?.email && env.demo?.password);
}

function safeEqualSecret(a, b) {
    const bufA = Buffer.from(String(a || ""), "utf8");
    const bufB = Buffer.from(String(b || ""), "utf8");
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function parseSealedLoginSession(rawUnsealed) {
    if (!rawUnsealed) return { accessToken: "", refreshToken: "", expiresIn: 3600 };
    if (rawUnsealed.startsWith("{")) {
        try {
            const parsed = JSON.parse(rawUnsealed);
            return {
                accessToken: parsed.accessToken || "",
                refreshToken: parsed.refreshToken || "",
                expiresIn: Number(parsed.expiresIn) || 3600
            };
        } catch (_err) {
            // fall through to legacy raw token string
        }
    }
    return { accessToken: rawUnsealed, refreshToken: "", expiresIn: 3600 };
}

async function findSupabaseUserByEmail(email) {
    const normalized = String(email || "").trim().toLowerCase();
    let page = 1;
    const perPage = 200;

    while (page <= 10) {
        const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
        if (error) {
            const svcErr = new Error("Authentication service is temporarily unavailable. Please try again later.");
            svcErr.statusCode = 503;
            svcErr.code = "AUTH_SERVICE_UNAVAILABLE";
            throw svcErr;
        }
        if (!data || !Array.isArray(data.users)) {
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

        const challenge = await otpService.createChallenge({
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
            await otpService.invalidateChallenge(challenge.challengeId);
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
        const verified = await otpService.verifyChallenge({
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
            await profileService.upsertProfile({
                id: updated.user.id,
                email: updated.user.email || email,
                full_name: meta.full_name || "",
                phone: meta.phone || ""
            });
        } catch (profileErr) {
            logger.warn("[profile] Profile sync failed", profileErr.message);
        }

        if (verified.sealedSession) {
            try {
                const pendingPassword = otpService.unsealSessionToken(verified.sealedSession);
                const { data: sessionData, error: signInErr } = await supabase.auth.signInWithPassword({
                    email,
                    password: pendingPassword
                });
                if (!signInErr && sessionData?.session?.access_token) {
                    setSessionCookies(req, res, sessionData.session);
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
                user: formattedUser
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
        const challenge = await otpService.resendChallenge({
            challengeId,
            email,
            purpose: "registration"
        });

        const user = await findSupabaseUserByEmail(email).catch(() => null);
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
            await otpService.invalidateChallenge(challenge.challengeId);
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

        if (isTrustedDemoAccount(data.user)) {
            return sendError(res, {
                status: 403,
                message: "Use the \"Try Demo Account\" button below to sign in to the Judge Demo account.",
                code: "USE_DEMO_LOGIN_BUTTON"
            });
        }

        const sealedSession = otpService.sealSessionToken(JSON.stringify({
            accessToken: data.session.access_token,
            refreshToken: data.session.refresh_token || "",
            expiresIn: Number(data.session.expires_in) || 3600
        }));
        const challenge = await otpService.createChallenge({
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
            await otpService.invalidateChallenge(challenge.challengeId);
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
        const verified = await otpService.verifyChallenge({
            challengeId,
            email,
            purpose: "login",
            otp
        });

        const sessionPayload = parseSealedLoginSession(otpService.unsealSessionToken(verified.sealedSession));
        const { data, error } = await supabase.auth.getUser(sessionPayload.accessToken);

        if (error || !data?.user) {
            return sendError(res, {
                status: 401,
                message: "Login session expired. Please sign in again.",
                code: "SESSION_EXPIRED"
            });
        }

        setSessionCookies(req, res, {
            access_token: sessionPayload.accessToken,
            refresh_token: sessionPayload.refreshToken,
            expires_in: sessionPayload.expiresIn
        });

        try {
            const existingProfile = await profileService.getProfileByUserId(data.user.id, sessionPayload.accessToken);
            if (!existingProfile) {
                const loginMeta = data.user.user_metadata || {};
                await profileService.upsertProfile({
                    id: data.user.id,
                    email: data.user.email || email,
                    full_name: loginMeta.full_name || loginMeta.name || "",
                    phone: loginMeta.phone || ""
                }, sessionPayload.accessToken);
            }
        } catch (profileErr) {
            logger.warn("[profile] Login profile sync warning", profileErr.message);
        }

        const formattedUser = formatSupabaseUser(data.user);
        return sendSuccess(res, {
            message: "Login successful.",
            data: {
                user: formattedUser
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
        const challenge = await otpService.resendChallenge({
            challengeId,
            email,
            purpose: "login"
        });

        const user = await findSupabaseUserByEmail(email).catch(() => null);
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
            await otpService.invalidateChallenge(challenge.challengeId);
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

async function me(req, res, next) {
    try {
        const baseUser = formatSupabaseUser(req.supabaseUser);
        const profile = await profileService.getProfileByUserId(req.user.id, req.accessToken).catch(() => null);
        const formattedUser = profile
            ? {
                ...baseUser,
                name: profile.full_name || baseUser.name,
                full_name: profile.full_name || baseUser.name,
                phone: profile.phone ?? baseUser.phone,
                dob: profile.dob ?? baseUser.dob,
                gender: profile.gender ?? baseUser.gender,
                college: profile.college ?? baseUser.college,
                department: profile.department ?? baseUser.department,
                year: profile.year ?? baseUser.year,
                address: profile.address ?? baseUser.address,
                photo: profile.photo ?? baseUser.photo,
                createdAt: profile.createdAt || baseUser.createdAt
            }
            : baseUser;

        return sendSuccess(res, {
            message: "Authenticated user retrieved.",
            data: { user: formattedUser },
            extra: { user: formattedUser }
        });
    } catch (err) {
        next(err);
    }
}

async function logout(req, res) {
    const token = (req.cookies && req.cookies[COOKIE_NAME]) ||
        (req.headers.authorization && req.headers.authorization.startsWith("Bearer ")
            ? req.headers.authorization.slice(7).trim()
            : "");

    if (token && typeof supabaseAdmin.auth?.admin?.signOut === "function") {
        await supabaseAdmin.auth.admin.signOut(token, "global").catch(() => {});
    }

    clearSessionCookies(req, res);

    return sendSuccess(res, {
        message: "Logged out successfully."
    });
}

async function getDemoConfig(_req, res) {
    if (!isDemoModeReady()) {
        return sendSuccess(res, {
            message: "Judge demo mode is disabled.",
            data: { enabled: false },
            extra: { enabled: false }
        });
    }

    return sendSuccess(res, {
        message: "Judge demo mode is enabled.",
        data: {
            enabled: true,
            email: env.demo.email,
            password: env.demo.password
        },
        extra: {
            enabled: true,
            email: env.demo.email,
            password: env.demo.password
        }
    });
}

async function demoLogin(req, res, next) {
    try {
        if (!isDemoModeReady()) {
            return sendError(res, {
                status: 403,
                message: "Judge demo login is not enabled on this server.",
                code: "DEMO_LOGIN_DISABLED"
            });
        }

        const body = req.body && typeof req.body === "object" ? req.body : {};
        if (body.email !== undefined) {
            const suppliedEmail = String(body.email || "").trim().toLowerCase();
            if (suppliedEmail !== env.demo.email) {
                return sendError(res, {
                    status: 401,
                    message: "Invalid demo account credentials.",
                    code: "INVALID_DEMO_CREDENTIALS"
                });
            }
        }
        if (body.password !== undefined) {
            if (!safeEqualSecret(String(body.password || ""), env.demo.password)) {
                return sendError(res, {
                    status: 401,
                    message: "Invalid demo account credentials.",
                    code: "INVALID_DEMO_CREDENTIALS"
                });
            }
        }

        const { data, error } = await supabase.auth.signInWithPassword({
            email: env.demo.email,
            password: env.demo.password
        });

        if (error || !data?.user || !data?.session) {
            return sendError(res, {
                status: 401,
                message: "Configured demo account credentials could not be verified.",
                code: "DEMO_AUTH_FAILED"
            });
        }

        const authEmail = String(data.user.email || "").trim().toLowerCase();
        const isEmailVerified = Boolean(data.user.email_confirmed_at);
        const isMarkedDemo = Boolean(
            data.user.app_metadata?.demo_account === true ||
            data.user.app_metadata?.role === "demo"
        );

        if (authEmail !== env.demo.email || !isEmailVerified || !isMarkedDemo) {
            return sendError(res, {
                status: 403,
                message: "The configured demo account must be email-verified and marked with demo_account server metadata.",
                code: "DEMO_ACCOUNT_INVALID"
            });
        }

        const meta = data.user.user_metadata || {};
        try {
            await profileService.upsertProfile({
                id: data.user.id,
                email: data.user.email || env.demo.email,
                full_name: meta.full_name || meta.name || "Judge Demo Account",
                phone: meta.phone || ""
            }, data.session.access_token);
        } catch (profileErr) {
            logger.warn("[profile] Demo profile sync warning", profileErr.message);
        }

        const seedStatus = await demoService.ensureDemoWorkspaceSeeded(data.user.id, data.session.access_token);

        setSessionCookies(req, res, data.session);

        const formattedUser = formatSupabaseUser({
            ...data.user,
            user_metadata: {
                ...meta,
                full_name: meta.full_name || meta.name || "Judge Demo Account"
            }
        });

        return sendSuccess(res, {
            message: "Signed in to the Judge Demo Account.",
            data: {
                user: formattedUser,
                demo: {
                    seeded: seedStatus.seeded,
                    conversationId: seedStatus.conversationId,
                    analysisId: seedStatus.analysisId
                }
            },
            extra: {
                user: formattedUser,
                demo: {
                    seeded: seedStatus.seeded,
                    conversationId: seedStatus.conversationId,
                    analysisId: seedStatus.analysisId
                }
            }
        });
    } catch (err) {
        next(err);
    }
}

async function resetDemoWorkspace(req, res, next) {
    try {
        if (!req.user?.isDemo && !isTrustedDemoAccount(req.supabaseUser)) {
            return sendError(res, {
                status: 403,
                message: "Demo reset is restricted to the Judge Demo account.",
                code: "DEMO_ACTION_FORBIDDEN"
            });
        }

        const restored = await demoService.resetDemoWorkspace(req.user.id, req.accessToken);
        return sendSuccess(res, {
            message: "Original demonstration workspace restored.",
            data: restored,
            extra: restored
        });
    } catch (err) {
        next(err);
    }
}

module.exports = {
    register,
    verifyRegistrationOtp,
    resendRegistrationOtp,
    login,
    verifyLoginOtp,
    resendLoginOtp,
    getDemoConfig,
    demoLogin,
    resetDemoWorkspace,
    me,
    logout
};
