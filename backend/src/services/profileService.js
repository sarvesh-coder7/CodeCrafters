const db = require("../config/database");

function mapProfileRow(row) {
    if (!row) return null;
    return {
        id: row.id,
        email: row.email || "",
        full_name: row.full_name || "",
        name: row.full_name || "",
        phone: row.phone || "",
        dob: row.dob || "",
        gender: row.gender || "",
        college: row.college || "",
        department: row.department || "",
        year: row.year_of_study || "",
        address: row.address || "",
        photo: row.photo || "",
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : (row.created_at || null),
        updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : (row.updated_at || null)
    };
}

async function getProfileByUserId(userId) {
    if (!userId) return null;
    const mode = db.getDatabaseMode();

    if (mode === "mysql") {
        const rows = await db.query(
            `SELECT id, email, full_name, phone, dob, gender, college, department, year_of_study, address, photo, created_at, updated_at
             FROM profiles
             WHERE id = ?
             LIMIT 1`,
            [String(userId)],
            { resourceName: "profiles" }
        );
        return mapProfileRow(rows[0] || null);
    }

    if (mode === "sqlite") {
        const row = db.prepare(`
            SELECT id, email, full_name, phone, dob, gender, college, department, year_of_study, address, photo, created_at, updated_at
            FROM profiles
            WHERE id = ?
            LIMIT 1
        `).get(String(userId));
        return mapProfileRow(row || null);
    }

    return null;
}

async function upsertProfile(profile = {}) {
    const id = String(profile.id || "").trim();
    if (!id) {
        const err = new Error("User ID is required to save profile.");
        err.statusCode = 400;
        throw err;
    }

    const mode = db.requirePersistentDatabase();
    const fields = {
        id,
        email: String(profile.email || "").trim().toLowerCase(),
        full_name: String(profile.full_name ?? profile.name ?? "").trim(),
        phone: String(profile.phone ?? "").trim(),
        dob: String(profile.dob ?? "").trim(),
        gender: String(profile.gender ?? "").trim(),
        college: String(profile.college ?? "").trim(),
        department: String(profile.department ?? "").trim(),
        year_of_study: String(profile.year ?? profile.year_of_study ?? "").trim(),
        address: String(profile.address ?? "").trim(),
        photo: String(profile.photo ?? "")
    };

    if (mode === "mysql") {
        await db.query(
            `INSERT INTO profiles (
                id, email, full_name, phone, dob, gender, college, department, year_of_study, address, photo
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
                email = IF(VALUES(email) <> '', VALUES(email), email),
                full_name = VALUES(full_name),
                phone = VALUES(phone),
                dob = VALUES(dob),
                gender = VALUES(gender),
                college = VALUES(college),
                department = VALUES(department),
                year_of_study = VALUES(year_of_study),
                address = VALUES(address),
                photo = VALUES(photo),
                updated_at = CURRENT_TIMESTAMP(3)`,
            [
                fields.id,
                fields.email,
                fields.full_name,
                fields.phone,
                fields.dob,
                fields.gender,
                fields.college,
                fields.department,
                fields.year_of_study,
                fields.address,
                fields.photo
            ],
            { resourceName: "profiles" }
        );
        return getProfileByUserId(id);
    }

    db.prepare(`
        INSERT INTO profiles (
            id, email, full_name, phone, dob, gender, college, department, year_of_study, address, photo, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
            email = CASE WHEN excluded.email <> '' THEN excluded.email ELSE profiles.email END,
            full_name = excluded.full_name,
            phone = excluded.phone,
            dob = excluded.dob,
            gender = excluded.gender,
            college = excluded.college,
            department = excluded.department,
            year_of_study = excluded.year_of_study,
            address = excluded.address,
            photo = excluded.photo,
            updated_at = CURRENT_TIMESTAMP
    `).run(
        fields.id,
        fields.email,
        fields.full_name,
        fields.phone,
        fields.dob,
        fields.gender,
        fields.college,
        fields.department,
        fields.year_of_study,
        fields.address,
        fields.photo
    );
    return getProfileByUserId(id);
}

async function deleteProfileByUserId(userId) {
    if (!userId) return false;
    const mode = db.getDatabaseMode();

    if (mode === "mysql") {
        const res = await db.query(
            "DELETE FROM profiles WHERE id = ?",
            [String(userId)],
            { resourceName: "profiles" }
        );
        return Number(res?.affectedRows || 0) > 0;
    }

    if (mode === "sqlite") {
        const res = db.prepare("DELETE FROM profiles WHERE id = ?").run(String(userId));
        return Number(res?.changes || 0) > 0;
    }

    return false;
}

module.exports = {
    getProfileByUserId,
    upsertProfile,
    deleteProfileByUserId
};
