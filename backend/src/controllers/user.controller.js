const { z } = require("zod");
const { supabaseAdmin } = require("../config/supabase");
const { sendSuccess, sendError } = require("../utils/response");
const { COOKIE_NAME } = require("../middleware/auth.middleware");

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
        const { data: profile, error } = await supabaseAdmin
            .from("profiles")
            .select("id, full_name, phone, created_at, updated_at")
            .eq("id", req.user.id)
            .maybeSingle();

        if (error) {
            return sendError(res, {
                status: 500,
                message: "Unable to load profile.",
                code: "PROFILE_FETCH_FAILED"
            });
        }

        const meta = req.supabaseUser?.user_metadata || {};
        const userPayload = {
            id: req.user.id,
            full_name: profile?.full_name || meta.full_name || "",
            name: profile?.full_name || meta.full_name || "",
            email: req.user.email,
            phone: profile?.phone || meta.phone || "",
            dob: meta.dob || "",
            gender: meta.gender || "",
            college: meta.college || "",
            department: meta.department || "",
            year: meta.year || "",
            address: meta.address || "",
            photo: meta.photo || "",
            createdAt: profile?.created_at || req.supabaseUser?.created_at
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
        const meta = { ...(req.supabaseUser?.user_metadata || {}) };

        if (fullName !== undefined) meta.full_name = fullName;
        if (updates.phone !== undefined) meta.phone = updates.phone;
        if (updates.dob !== undefined) meta.dob = updates.dob;
        if (updates.gender !== undefined) meta.gender = updates.gender;
        if (updates.college !== undefined) meta.college = updates.college;
        if (updates.department !== undefined) meta.department = updates.department;
        if (updates.year !== undefined) meta.year = updates.year;
        if (updates.address !== undefined) meta.address = updates.address;

        const { data: updatedAuth, error: authErr } = await supabaseAdmin.auth.admin.updateUserById(req.user.id, {
            user_metadata: meta
        });

        if (authErr) {
            return sendError(res, {
                status: 400,
                message: authErr.message || "Failed to update profile.",
                code: "PROFILE_UPDATE_FAILED"
            });
        }

        const profileUpsert = {
            id: req.user.id,
            full_name: meta.full_name || "",
            phone: meta.phone || ""
        };

        const { error: profileErr } = await supabaseAdmin.from("profiles").upsert(profileUpsert);
        if (profileErr) {
            console.warn("[supabase] Profile update warning:", profileErr.message);
        }

        const userPayload = {
            id: req.user.id,
            full_name: meta.full_name || "",
            name: meta.full_name || "",
            email: updatedAuth.user?.email || req.user.email,
            phone: meta.phone || "",
            dob: meta.dob || "",
            gender: meta.gender || "",
            college: meta.college || "",
            department: meta.department || "",
            year: meta.year || "",
            address: meta.address || "",
            photo: meta.photo || ""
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
        await supabaseAdmin.from("profiles").delete().eq("id", req.user.id);
        const { error } = await supabaseAdmin.auth.admin.deleteUser(req.user.id);

        if (error) {
            return sendError(res, {
                status: 400,
                message: error.message || "Unable to delete account.",
                code: "ACCOUNT_DELETE_FAILED"
            });
        }

        res.clearCookie(COOKIE_NAME, { path: "/" });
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
