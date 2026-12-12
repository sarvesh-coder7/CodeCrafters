const { z } = require("zod");
const { supabaseAdmin } = require("../config/supabase");
const { sendSuccess, sendError } = require("../utils/response");
const { clearSessionCookies, isTrustedDemoAccount } = require("../middleware/auth.middleware");
const { deleteAllUserRecords } = require("../services/developerBriefService");
const profileService = require("../services/profileService");
const logger = require("../utils/logger");

const updateProfileSchema = z.object({
    full_name: z.string().trim().min(1, "Full name cannot be empty.").max(80).optional(),
    name: z.string().trim().min(1, "Full name cannot be empty.").max(80).optional(),
    phone: z
        .string()
        .trim()
        .min(7, "Please enter a valid phone number.")
        .max(30, "Phone number is too long.")
        .regex(/^[+\d\s().-]+$/, "Please enter a valid phone number.")
        .optional()
        .or(z.literal("")),
    dob: z.string().trim().max(30).optional(),
    gender: z.string().trim().max(30).optional(),
    college: z.string().trim().max(120).optional(),
    department: z.string().trim().max(120).optional(),
    year: z.string().trim().max(60).optional(),
    address: z.string().trim().max(500).optional()
});

async function getMyProfile(req, res, next) {
    try {
        let profile = await profileService.getProfileByUserId(req.user.id, req.accessToken);
        const meta = req.supabaseUser?.user_metadata || {};

        if (!profile && (meta.full_name || meta.name || meta.phone || req.user.email)) {
            profile = await profileService.upsertProfile({
                id: req.user.id,
                email: req.user.email || "",
                full_name: meta.full_name || meta.name || "",
                phone: meta.phone || "",
                dob: meta.dob || "",
                gender: meta.gender || "",
                college: meta.college || "",
                department: meta.department || "",
                year: meta.year || "",
                address: meta.address || "",
                photo: meta.photo || ""
            }, req.accessToken).catch((err) => {
                logger.warn("[profile] Auto-seed profile warning", err.message);
                return null;
            });
        }

        const fullName = profile?.full_name || meta.full_name || meta.name || "";
        const userPayload = {
            id: req.user.id,
            full_name: fullName,
            name: fullName,
            email: profile?.email || req.user.email,
            phone: profile ? profile.phone : (meta.phone || ""),
            dob: profile ? profile.dob : (meta.dob || ""),
            gender: profile ? profile.gender : (meta.gender || ""),
            college: profile ? profile.college : (meta.college || ""),
            department: profile ? profile.department : (meta.department || ""),
            year: profile ? profile.year : (meta.year || ""),
            address: profile ? profile.address : (meta.address || ""),
            photo: profile ? profile.photo : (meta.photo || ""),
            isDemo: Boolean(req.user.isDemo || isTrustedDemoAccount(req.supabaseUser)),
            createdAt: profile?.createdAt || req.supabaseUser?.created_at
        };

        return sendSuccess(res, {
            message: "Profile retrieved successfully.",
            data: { user: userPayload },
            extra: { user: userPayload }
        });
    } catch (err) {
        next(err);
    }
}

async function updateMyProfile(req, res, next) {
    try {
        if (req.user?.isDemo || isTrustedDemoAccount(req.supabaseUser)) {
            return sendError(res, {
                status: 403,
                message: "The Judge Demo account identity, password, and role cannot be modified.",
                code: "DEMO_ACTION_FORBIDDEN"
            });
        }

        const parsed = updateProfileSchema.safeParse(req.body);
        if (!parsed.success) {
            return sendError(res, {
                status: 400,
                message: parsed.error.errors[0].message,
                code: "VALIDATION_ERROR"
            });
        }

        const updates = parsed.data;
        const fullName = updates.full_name ?? updates.name;
        const existingProfile = await profileService.getProfileByUserId(req.user.id, req.accessToken).catch(() => null);
        const meta = { ...(req.supabaseUser?.user_metadata || {}) };

        const merged = {
            id: req.user.id,
            email: req.user.email || existingProfile?.email || "",
            full_name: fullName !== undefined ? fullName : (existingProfile?.full_name || meta.full_name || meta.name || ""),
            phone: updates.phone !== undefined ? updates.phone : (existingProfile?.phone ?? meta.phone ?? ""),
            dob: updates.dob !== undefined ? updates.dob : (existingProfile?.dob ?? meta.dob ?? ""),
            gender: updates.gender !== undefined ? updates.gender : (existingProfile?.gender ?? meta.gender ?? ""),
            college: updates.college !== undefined ? updates.college : (existingProfile?.college ?? meta.college ?? ""),
            department: updates.department !== undefined ? updates.department : (existingProfile?.department ?? meta.department ?? ""),
            year: updates.year !== undefined ? updates.year : (existingProfile?.year ?? meta.year ?? ""),
            address: updates.address !== undefined ? updates.address : (existingProfile?.address ?? meta.address ?? ""),
            photo: existingProfile?.photo ?? meta.photo ?? ""
        };

        const savedProfile = await profileService.upsertProfile(merged, req.accessToken);

        // Keep Supabase Auth identity metadata synced best-effort
        meta.full_name = savedProfile.full_name;
        meta.phone = savedProfile.phone;
        meta.dob = savedProfile.dob;
        meta.gender = savedProfile.gender;
        meta.college = savedProfile.college;
        meta.department = savedProfile.department;
        meta.year = savedProfile.year;
        meta.address = savedProfile.address;

        let updatedAuthEmail = req.user.email;
        if (typeof supabaseAdmin.auth?.admin?.updateUserById === "function") {
            const { data: updatedAuth, error: authErr } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
                user_metadata: meta
            });
            if (authErr) {
                logger.warn("[supabase-auth] Identity metadata sync warning", authErr.message);
            } else if (updatedAuth?.user?.email) {
                updatedAuthEmail = updatedAuth.user.email;
            }
        }

        const userPayload = {
            id: req.user.id,
            full_name: savedProfile.full_name,
            name: savedProfile.full_name,
            email: updatedAuthEmail,
            phone: savedProfile.phone,
            dob: savedProfile.dob,
            gender: savedProfile.gender,
            college: savedProfile.college,
            department: savedProfile.department,
            year: savedProfile.year,
            address: savedProfile.address,
            photo: savedProfile.photo,
            createdAt: savedProfile.createdAt
        };

        return sendSuccess(res, {
            message: "Profile updated successfully.",
            data: { user: userPayload },
            extra: { user: userPayload }
        });
    } catch (err) {
        next(err);
    }
}

async function deleteMyAccount(req, res, next) {
    try {
        if (req.user?.isDemo || isTrustedDemoAccount(req.supabaseUser)) {
            return sendError(res, {
                status: 403,
                message: "The Judge Demo account cannot be deleted. Use \"Restore Sample Data\" to reset the demo workspace instead.",
                code: "DEMO_ACTION_FORBIDDEN"
            });
        }

        await deleteAllUserRecords(req.user.id);
        const { error } = await supabaseAdmin.auth.admin.deleteUser(req.user.id);

        if (error) {
            return sendError(res, {
                status: 400,
                message: error.message || "Unable to delete account.",
                code: "ACCOUNT_DELETE_FAILED"
            });
        }

        clearSessionCookies(req, res);
        return sendSuccess(res, {
            message: "Account deleted successfully."
        });
    } catch (err) {
        next(err);
    }
}

module.exports = {
    getMyProfile,
    updateMyProfile,
    deleteMyAccount
};
