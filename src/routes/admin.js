/* routes/admin.js — API cho các trang Quản trị (chỉ tài khoản ADMIN)
   GET    /api/admin/stats
   GET    /api/admin/options/units
   GET    /api/admin/users                 ?keyword=&vai_tro=&trang_thai=&ma_don_vi=
   POST   /api/admin/users                 body: { ho_ten, email, ten_dang_nhap?, vai_tro, ma_don_vi?, mat_khau? }
   POST   /api/admin/users/bulk            body: { rows: [{ ho_ten, email, ma_don_vi? }], ma_don_vi? }
   PUT    /api/admin/users/:id             body: { ho_ten, email, ten_dang_nhap, vai_tro, ma_don_vi }
   PATCH  /api/admin/users/:id/status      body: { trang_thai }
   POST   /api/admin/users/:id/reset-password
   GET    /api/admin/reports              -> số liệu cho trang Thống kê
   Mật khẩu tạo ra chỉ trả về MỘT LẦN trong phản hồi để quản trị viên gửi cho giảng viên.
*/
const express = require("express");
const router = express.Router();
const db = require("../db");
const auth = require("../middleware/auth");

const ROLES = Object.values(auth.ROLES);
const STATUSES = ["HOAT_DONG", "NGUNG_HOAT_DONG", "BI_KHOA"];
const MAX_BULK = 200;
const text = (v) => String(v ?? "").trim();
const isPosInt = (v) => Number.isInteger(v) && v > 0;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const USERNAME_RE = /^[a-z0-9._-]{3,50}$/;

function fail(res, status, message, errors) {
    return res.status(status).json({ success: false, message, errors: errors || [] });
}

const USER_COLUMNS = `nd.ma_nguoi_dung, nd.ho_ten, nd.email, nd.ten_dang_nhap, nd.vai_tro,
       nd.ma_don_vi, dv.ten_don_vi, nd.trang_thai, nd.doi_mat_khau,
       nd.lan_dang_nhap_cuoi, nd.ngay_tao, nd.ngay_cap_nhat,
       cap.ho_ten AS nguoi_cap,
       (SELECT COUNT(*) FROM cau_hoi q WHERE q.nguoi_tao = nd.ma_nguoi_dung)  AS so_cau_hoi,
       (SELECT COUNT(*) FROM ma_tran_de m
          WHERE m.nguon <> 'TU_DONG' AND m.ma_hoc_phan IN (SELECT pc.ma_hoc_phan FROM phan_cong_giang_day pc WHERE pc.ma_nguoi_dung = nd.ma_nguoi_dung)
            AND (m.nguon <> 'GIANG_VIEN' OR m.nguoi_tao = nd.ma_nguoi_dung)) AS so_ma_tran,
       (SELECT COUNT(*) FROM de_thi d WHERE d.nguoi_tao = nd.ma_nguoi_dung)   AS so_de_thi`;

const shapeUser = (u) => ({
    ...u,
    ma_nguoi_dung: Number(u.ma_nguoi_dung),
    doi_mat_khau: Boolean(Number(u.doi_mat_khau)),
    ten_vai_tro: auth.ROLE_LABEL[u.vai_tro] || u.vai_tro,
    so_cau_hoi: Number(u.so_cau_hoi || 0),
    so_ma_tran: Number(u.so_ma_tran || 0),
    so_de_thi: Number(u.so_de_thi || 0),
});

async function fetchUser(conn, id) {
    const [rows] = await conn.query(
        `SELECT ${USER_COLUMNS}
           FROM nguoi_dung nd
           LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
           LEFT JOIN nguoi_dung cap ON cap.ma_nguoi_dung = nd.nguoi_cap_tai_khoan
          WHERE nd.ma_nguoi_dung = ?`,
        [id],
    );
    return rows[0] ? shapeUser(rows[0]) : null;
}

/* Tên đăng nhập gợi ý từ email, thêm số nếu đã có người dùng */
function baseUsername(email, name) {
    const fromEmail = text(email).split("@")[0];
    const source = fromEmail || text(name);
    const clean = source
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, ".")
        .replace(/^[._-]+|[._-]+$/g, "")
        .slice(0, 40);
    return clean.length >= 3 ? clean : `gv.${clean || "moi"}`;
}
function uniqueUsername(base, taken) {
    let name = base;
    let i = 1;
    while (taken.has(name)) {
        i += 1;
        name = `${base}${i}`;
    }
    taken.add(name);
    return name;
}

async function checkUnit(conn, unitId) {
    if (unitId == null) return null;
    if (!isPosInt(unitId)) return "Đơn vị không hợp lệ.";
    const [rows] = await conn.query(
        "SELECT ma_don_vi FROM don_vi WHERE ma_don_vi = ? AND trang_thai = 'HOAT_DONG'",
        [unitId],
    );
    return rows.length ? null : "Đơn vị không tồn tại hoặc đã ngừng hoạt động.";
}

/* Còn bao nhiêu quản trị viên đang hoạt động (trừ một người) */
async function otherActiveAdmins(conn, exceptId) {
    const [rows] = await conn.query(
        `SELECT COUNT(*) AS n FROM nguoi_dung
          WHERE vai_tro = 'ADMIN' AND trang_thai = 'HOAT_DONG' AND ma_nguoi_dung <> ?`,
        [exceptId],
    );
    return Number(rows[0].n);
}

/* ---------------- Thống kê cho trang tổng quan quản trị ---------------- */
router.get("/stats", async (req, res) => {
    try {
        const [[s]] = await db.query(
            `SELECT COUNT(*)                                    AS tong,
                    SUM(vai_tro = 'ADMIN')                      AS quan_tri,
                    SUM(vai_tro = 'GIANG_VIEN')                 AS giang_vien,
                    SUM(trang_thai = 'HOAT_DONG')               AS hoat_dong,
                    SUM(trang_thai = 'BI_KHOA')                 AS bi_khoa,
                    SUM(trang_thai = 'NGUNG_HOAT_DONG')         AS ngung,
                    SUM(doi_mat_khau = 1)                       AS chua_doi_mat_khau,
                    SUM(lan_dang_nhap_cuoi IS NULL)             AS chua_dang_nhap,
                    SUM(lan_dang_nhap_cuoi >= NOW() - INTERVAL 7 DAY) AS dang_nhap_7_ngay
               FROM nguoi_dung`,
        );
        const [recentLogins] = await db.query(
            `SELECT ${USER_COLUMNS}
               FROM nguoi_dung nd
               LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
               LEFT JOIN nguoi_dung cap ON cap.ma_nguoi_dung = nd.nguoi_cap_tai_khoan
              WHERE nd.lan_dang_nhap_cuoi IS NOT NULL
              ORDER BY nd.lan_dang_nhap_cuoi DESC LIMIT 6`,
        );
        const [recentAccounts] = await db.query(
            `SELECT ${USER_COLUMNS}
               FROM nguoi_dung nd
               LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
               LEFT JOIN nguoi_dung cap ON cap.ma_nguoi_dung = nd.nguoi_cap_tai_khoan
              ORDER BY nd.ngay_tao DESC, nd.ma_nguoi_dung DESC LIMIT 6`,
        );
        const [byUnit] = await db.query(
            `SELECT COALESCE(dv.ten_don_vi, 'Chưa phân đơn vị') AS ten_don_vi, COUNT(*) AS so_luong
               FROM nguoi_dung nd
               LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
              WHERE nd.vai_tro = 'GIANG_VIEN'
              GROUP BY dv.ten_don_vi
              ORDER BY so_luong DESC`,
        );
        const [[content]] = await db.query(
            `SELECT (SELECT COUNT(*) FROM cau_hoi)    AS cau_hoi,
                    (SELECT COUNT(*) FROM ma_tran_de) AS ma_tran,
                    (SELECT COUNT(*) FROM de_thi)     AS de_thi,
                    (SELECT COUNT(*) FROM hoc_phan)   AS hoc_phan`,
        );
        const num = (o) =>
            Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v || 0)]));
        res.json({
            success: true,
            stats: num(s),
            content: num(content),
            byUnit: byUnit.map((r) => ({ ...r, so_luong: Number(r.so_luong) })),
            recentLogins: recentLogins.map(shapeUser),
            recentAccounts: recentAccounts.map(shapeUser),
        });
    } catch (err) {
        console.error("GET /api/admin/stats:", err);
        fail(res, 500, "Không tải được thống kê.");
    }
});

router.get("/options/units", async (req, res) => {
    try {
        const [units] = await db.query(
            `SELECT dv.ma_don_vi, dv.ten_don_vi, dv.loai_don_vi, k.ten_don_vi AS ten_khoa
               FROM don_vi dv
               LEFT JOIN don_vi k ON k.ma_don_vi = dv.ma_don_vi_cap_tren
              WHERE dv.trang_thai = 'HOAT_DONG'
              ORDER BY COALESCE(k.ten_don_vi, dv.ten_don_vi), dv.loai_don_vi = 'BO_MON', dv.ten_don_vi`,
        );
        res.json({ success: true, units });
    } catch (err) {
        console.error("GET /api/admin/options/units:", err);
        fail(res, 500, "Không tải được danh sách đơn vị.");
    }
});

/* ---------------- Danh sách tài khoản ---------------- */
router.get("/users", async (req, res) => {
    const where = [];
    const params = [];
    const keyword = text(req.query.keyword);
    if (keyword) {
        where.push("(nd.ho_ten LIKE ? OR nd.email LIKE ? OR nd.ten_dang_nhap LIKE ?)");
        params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
    }
    if (ROLES.includes(req.query.vai_tro)) {
        where.push("nd.vai_tro = ?");
        params.push(req.query.vai_tro);
    }
    if (STATUSES.includes(req.query.trang_thai)) {
        where.push("nd.trang_thai = ?");
        params.push(req.query.trang_thai);
    } else if (req.query.trang_thai === "CHUA_DOI_MAT_KHAU") {
        where.push("nd.doi_mat_khau = 1");
    }
    const unit = Number(req.query.ma_don_vi);
    if (isPosInt(unit)) {
        where.push("nd.ma_don_vi = ?");
        params.push(unit);
    }
    try {
        const [rows] = await db.query(
            `SELECT ${USER_COLUMNS}
               FROM nguoi_dung nd
               LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
               LEFT JOIN nguoi_dung cap ON cap.ma_nguoi_dung = nd.nguoi_cap_tai_khoan
              ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
              ORDER BY nd.vai_tro = 'ADMIN' DESC, nd.ho_ten`,
            params,
        );
        res.json({ success: true, users: rows.map(shapeUser) });
    } catch (err) {
        console.error("GET /api/admin/users:", err);
        fail(res, 500, "Không tải được danh sách tài khoản.");
    }
});

/* ---------------- Tạo một tài khoản ---------------- */
router.post("/users", async (req, res) => {
    const name = text(req.body?.ho_ten);
    const email = text(req.body?.email).toLowerCase();
    let username = text(req.body?.ten_dang_nhap).toLowerCase();
    const role = req.body?.vai_tro || auth.ROLES.GIANG_VIEN;
    const unitId =
        req.body?.ma_don_vi == null || req.body?.ma_don_vi === ""
            ? null
            : Number(req.body.ma_don_vi);
    const customPassword = String(req.body?.mat_khau ?? "");

    const errors = [];
    if (!name) errors.push("Chưa nhập họ tên.");
    if (name.length > 255) errors.push("Họ tên tối đa 255 ký tự.");
    if (!EMAIL_RE.test(email)) errors.push("Email không hợp lệ.");
    if (username && !USERNAME_RE.test(username))
        errors.push("Tên đăng nhập 3–50 ký tự, chỉ gồm chữ thường không dấu, số, dấu chấm, gạch dưới, gạch ngang.");
    if (!ROLES.includes(role)) errors.push("Vai trò không hợp lệ.");
    if (customPassword) {
        const p = auth.passwordProblem(customPassword);
        if (p) errors.push(p);
    }
    if (errors.length) return fail(res, 400, errors[0], errors);

    try {
        const unitError = await checkUnit(db, unitId);
        if (unitError) return fail(res, 400, unitError);

        const [taken] = await db.query(
            "SELECT email, ten_dang_nhap FROM nguoi_dung WHERE email = ? OR ten_dang_nhap LIKE ?",
            [email, `${username || baseUsername(email, name)}%`],
        );
        if (taken.some((t) => t.email.toLowerCase() === email))
            return fail(res, 409, "Email này đã có tài khoản.");
        const takenNames = new Set(taken.map((t) => t.ten_dang_nhap.toLowerCase()));
        if (username && takenNames.has(username))
            return fail(res, 409, "Tên đăng nhập đã được sử dụng.");
        if (!username) username = uniqueUsername(baseUsername(email, name), takenNames);

        const password = customPassword || auth.generatePassword();
        const [result] = await db.query(
            `INSERT INTO nguoi_dung
                (email, ten_dang_nhap, mat_khau_bam, ho_ten, vai_tro, ma_don_vi, trang_thai, doi_mat_khau, nguoi_cap_tai_khoan)
             VALUES (?, ?, ?, ?, ?, ?, 'HOAT_DONG', 1, ?)`,
            [
                email,
                username,
                auth.hashPassword(password),
                name,
                role,
                unitId,
                req.session.user.ma_nguoi_dung,
            ],
        );
        res.status(201).json({
            success: true,
            message: `Đã tạo tài khoản cho ${name}.`,
            user: await fetchUser(db, result.insertId),
            credentials: { ho_ten: name, email, ten_dang_nhap: username, mat_khau: password },
        });
    } catch (err) {
        if (err.code === "ER_DUP_ENTRY")
            return fail(res, 409, "Email hoặc tên đăng nhập đã tồn tại.");
        console.error("POST /api/admin/users:", err);
        fail(res, 500, "Không tạo được tài khoản.");
    }
});

/* ---------------- Tạo nhiều tài khoản giảng viên ---------------- */
router.post("/users/bulk", async (req, res) => {
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const defaultUnit =
        req.body?.ma_don_vi == null || req.body?.ma_don_vi === ""
            ? null
            : Number(req.body.ma_don_vi);
    if (!rows.length) return fail(res, 400, "Danh sách giảng viên đang trống.");
    if (rows.length > MAX_BULK)
        return fail(res, 400, `Mỗi lần tạo tối đa ${MAX_BULK} tài khoản.`);

    const conn = await db.getConnection();
    try {
        const unitError = await checkUnit(conn, defaultUnit);
        if (unitError) return fail(res, 400, unitError);

        const clean = rows.map((r, i) => ({
            dong: i + 1,
            ho_ten: text(r?.ho_ten),
            email: text(r?.email).toLowerCase(),
        }));
        const emails = clean.map((r) => r.email).filter(Boolean);
        const [existing] = await conn.query(
            "SELECT email, ten_dang_nhap FROM nguoi_dung",
        );
        const usedEmails = new Set(existing.map((e) => e.email.toLowerCase()));
        const takenNames = new Set(existing.map((e) => e.ten_dang_nhap.toLowerCase()));
        const seen = new Set();
        const errors = [];
        clean.forEach((r) => {
            if (!r.ho_ten) errors.push(`Dòng ${r.dong}: thiếu họ tên.`);
            if (!EMAIL_RE.test(r.email)) errors.push(`Dòng ${r.dong}: email "${r.email}" không hợp lệ.`);
            else if (usedEmails.has(r.email)) errors.push(`Dòng ${r.dong}: email ${r.email} đã có tài khoản.`);
            else if (seen.has(r.email)) errors.push(`Dòng ${r.dong}: email ${r.email} bị lặp trong danh sách.`);
            seen.add(r.email);
        });
        if (errors.length)
            return fail(res, 400, "Danh sách có lỗi, chưa tạo tài khoản nào.", errors);

        await conn.beginTransaction();
        const credentials = [];
        for (const r of clean) {
            const username = uniqueUsername(baseUsername(r.email, r.ho_ten), takenNames);
            const password = auth.generatePassword();
            await conn.query(
                `INSERT INTO nguoi_dung
                    (email, ten_dang_nhap, mat_khau_bam, ho_ten, vai_tro, ma_don_vi, trang_thai, doi_mat_khau, nguoi_cap_tai_khoan)
                 VALUES (?, ?, ?, ?, 'GIANG_VIEN', ?, 'HOAT_DONG', 1, ?)`,
                [
                    r.email,
                    username,
                    auth.hashPassword(password),
                    r.ho_ten,
                    defaultUnit,
                    req.session.user.ma_nguoi_dung,
                ],
            );
            credentials.push({ ho_ten: r.ho_ten, email: r.email, ten_dang_nhap: username, mat_khau: password });
        }
        await conn.commit();
        res.status(201).json({
            success: true,
            message: `Đã tạo ${credentials.length} tài khoản giảng viên.`,
            credentials,
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        if (err.code === "ER_DUP_ENTRY")
            return fail(res, 409, "Có email hoặc tên đăng nhập bị trùng. Chưa tạo tài khoản nào.");
        console.error("POST /api/admin/users/bulk:", err);
        fail(res, 500, "Không tạo được tài khoản.");
    } finally {
        conn.release();
    }
});

/* ---------------- Sửa thông tin ---------------- */
router.put("/users/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã tài khoản không hợp lệ.");
    const name = text(req.body?.ho_ten);
    const email = text(req.body?.email).toLowerCase();
    const username = text(req.body?.ten_dang_nhap).toLowerCase();
    const role = req.body?.vai_tro;
    const unitId =
        req.body?.ma_don_vi == null || req.body?.ma_don_vi === ""
            ? null
            : Number(req.body.ma_don_vi);

    const errors = [];
    if (!name) errors.push("Chưa nhập họ tên.");
    if (!EMAIL_RE.test(email)) errors.push("Email không hợp lệ.");
    if (!USERNAME_RE.test(username))
        errors.push("Tên đăng nhập 3–50 ký tự, chỉ gồm chữ thường không dấu, số, dấu chấm, gạch dưới, gạch ngang.");
    if (!ROLES.includes(role)) errors.push("Vai trò không hợp lệ.");
    if (errors.length) return fail(res, 400, errors[0], errors);

    try {
        const current = await fetchUser(db, id);
        if (!current) return fail(res, 404, "Không tìm thấy tài khoản.");
        const unitError = await checkUnit(db, unitId);
        if (unitError) return fail(res, 400, unitError);

        if (current.vai_tro === "ADMIN" && role !== "ADMIN") {
            if (id === req.session.user.ma_nguoi_dung)
                return fail(res, 409, "Bạn không thể tự bỏ quyền quản trị của chính mình.");
            if ((await otherActiveAdmins(db, id)) === 0)
                return fail(res, 409, "Hệ thống phải còn ít nhất một quản trị viên đang hoạt động.");
        }

        await db.query(
            `UPDATE nguoi_dung
                SET ho_ten = ?, email = ?, ten_dang_nhap = ?, vai_tro = ?, ma_don_vi = ?
              WHERE ma_nguoi_dung = ?`,
            [name, email, username, role, unitId, id],
        );
        res.json({
            success: true,
            message: "Đã cập nhật tài khoản.",
            user: await fetchUser(db, id),
        });
    } catch (err) {
        if (err.code === "ER_DUP_ENTRY")
            return fail(res, 409, "Email hoặc tên đăng nhập đã được dùng cho tài khoản khác.");
        console.error("PUT /api/admin/users/:id:", err);
        fail(res, 500, "Không cập nhật được tài khoản.");
    }
});

/* ---------------- Khoá / mở khoá / ngừng hoạt động ---------------- */
router.patch("/users/:id/status", async (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.trang_thai;
    if (!isPosInt(id)) return fail(res, 400, "Mã tài khoản không hợp lệ.");
    if (!STATUSES.includes(status)) return fail(res, 400, "Trạng thái không hợp lệ.");
    try {
        const user = await fetchUser(db, id);
        if (!user) return fail(res, 404, "Không tìm thấy tài khoản.");
        if (status !== "HOAT_DONG") {
            if (id === req.session.user.ma_nguoi_dung)
                return fail(res, 409, "Bạn không thể tự khoá tài khoản đang đăng nhập.");
            if (user.vai_tro === "ADMIN" && (await otherActiveAdmins(db, id)) === 0)
                return fail(res, 409, "Hệ thống phải còn ít nhất một quản trị viên đang hoạt động.");
        }
        await db.query("UPDATE nguoi_dung SET trang_thai = ? WHERE ma_nguoi_dung = ?", [status, id]);
        const verb = { HOAT_DONG: "Đã mở khoá", BI_KHOA: "Đã khoá", NGUNG_HOAT_DONG: "Đã ngừng hoạt động" }[status];
        res.json({
            success: true,
            message: `${verb} tài khoản ${user.ten_dang_nhap}.`,
            user: await fetchUser(db, id),
        });
    } catch (err) {
        console.error("PATCH /api/admin/users/:id/status:", err);
        fail(res, 500, "Không đổi được trạng thái tài khoản.");
    }
});

/* ---------------- Đặt lại mật khẩu ---------------- */
router.post("/users/:id/reset-password", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã tài khoản không hợp lệ.");
    try {
        const user = await fetchUser(db, id);
        if (!user) return fail(res, 404, "Không tìm thấy tài khoản.");
        if (id === req.session.user.ma_nguoi_dung)
            return fail(res, 409, "Hãy dùng chức năng Đổi mật khẩu cho tài khoản của chính bạn.");
        const password = auth.generatePassword();
        await db.query(
            "UPDATE nguoi_dung SET mat_khau_bam = ?, doi_mat_khau = 1 WHERE ma_nguoi_dung = ?",
            [auth.hashPassword(password), id],
        );
        res.json({
            success: true,
            message: `Đã cấp mật khẩu mới cho ${user.ho_ten}. Phiên đăng nhập cũ của tài khoản này đã bị đăng xuất.`,
            credentials: { ho_ten: user.ho_ten, email: user.email, ten_dang_nhap: user.ten_dang_nhap, mat_khau: password },
        });
    } catch (err) {
        console.error("POST /api/admin/users/:id/reset-password:", err);
        fail(res, 500, "Không đặt lại được mật khẩu.");
    }
});

/* ---------------- Báo cáo cho trang Thống kê ---------------- */
router.get("/reports", async (req, res) => {
    // Chỉ đổi sang số các cột đếm; giữ nguyên chữ, ngày và null
    const COUNT_KEYS = new Set([
        "cau_hoi", "ma_tran", "de_thi", "de_da_duyet", "de", "trung_binh", "kho", "ma_hoc_phan", "ma_nguoi_dung", "hoc_phan",
    ]);
    const num = (o, all = false) =>
        Object.fromEntries(
            Object.entries(o).map(([k, v]) => [k, all || COUNT_KEYS.has(k) ? Number(v || 0) : v]),
        );
    try {
        const [[overview]] = await db.query(
            `SELECT (SELECT COUNT(*) FROM hoc_phan)                                   AS hoc_phan,
                    (SELECT COUNT(*) FROM hoc_phan WHERE trang_thai = 'HOAT_DONG')     AS hoc_phan_hoat_dong,
                    (SELECT COUNT(*) FROM cau_hoi)                                    AS cau_hoi,
                    (SELECT COUNT(*) FROM cau_hoi WHERE trang_thai = 'HOAT_DONG')      AS cau_hoi_hoat_dong,
                    (SELECT COUNT(*) FROM cau_hoi WHERE trang_thai = 'CHO_DUYET')      AS cau_hoi_cho_duyet,
                    (SELECT COUNT(*) FROM cau_hoi WHERE trang_thai = 'NHAP')           AS cau_hoi_nhap,
                    (SELECT COUNT(*) FROM cau_hoi WHERE trang_thai = 'NGUNG_HOAT_DONG') AS cau_hoi_ngung,
                    (SELECT COUNT(*) FROM cau_hoi WHERE nguoi_tao IS NULL)            AS cau_hoi_khong_ro_nguoi_tao,
                    (SELECT COUNT(*) FROM cau_hoi WHERE trang_thai = 'HOAT_DONG' AND so_lan_su_dung = 0) AS cau_hoi_chua_dung,
                    (SELECT COUNT(*) FROM ma_tran_de)                                 AS ma_tran,
                    (SELECT COUNT(*) FROM ma_tran_de WHERE trang_thai = 'DANG_SU_DUNG') AS ma_tran_san_sang,
                    (SELECT COUNT(*) FROM ma_tran_de WHERE trang_thai = 'NHAP')       AS ma_tran_nhap,
                    (SELECT COUNT(*) FROM de_thi)                                     AS de_thi,
                    (SELECT COUNT(*) FROM de_thi WHERE trang_thai = 'DA_DUYET')       AS de_thi_da_duyet,
                    (SELECT COUNT(*) FROM de_thi WHERE trang_thai IN ('NHAP','DA_SINH')) AS de_thi_cho_duyet,
                    (SELECT COUNT(*) FROM de_thi WHERE trang_thai = 'DA_LUU_TRU')     AS de_thi_luu_tru`,
        );
        const [byLevel] = await db.query(
            `SELECT muc_do_kho AS k, COUNT(*) AS n FROM cau_hoi WHERE trang_thai = 'HOAT_DONG' GROUP BY muc_do_kho`,
        );
        const [byType] = await db.query(
            `SELECT dang_cau_hoi AS k, COUNT(*) AS n FROM cau_hoi WHERE trang_thai = 'HOAT_DONG' GROUP BY dang_cau_hoi`,
        );
        const [byMonth] = await db.query(
            `SELECT DATE_FORMAT(thoi_diem_sinh_de, '%Y-%m') AS k, COUNT(*) AS n
               FROM de_thi
              WHERE thoi_diem_sinh_de >= DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01'), INTERVAL 5 MONTH)
              GROUP BY k ORDER BY k`,
        );
        const [lecturers] = await db.query(
            `SELECT nd.ma_nguoi_dung, nd.ho_ten, nd.email, nd.trang_thai, nd.lan_dang_nhap_cuoi,
                    dv.ten_don_vi,
                    (SELECT COUNT(*) FROM phan_cong_giang_day pc WHERE pc.ma_nguoi_dung = nd.ma_nguoi_dung) AS hoc_phan,
                    (SELECT COUNT(*) FROM cau_hoi q    WHERE q.ma_hoc_phan IN (SELECT pc.ma_hoc_phan FROM phan_cong_giang_day pc WHERE pc.ma_nguoi_dung = nd.ma_nguoi_dung)) AS cau_hoi,
                    (SELECT COUNT(*) FROM ma_tran_de m WHERE m.nguon = 'GIANG_VIEN' AND m.nguoi_tao = nd.ma_nguoi_dung
                        AND m.trang_thai = 'DANG_SU_DUNG') AS ma_tran,
                    (SELECT COUNT(*) FROM de_thi d     WHERE d.nguoi_tao = nd.ma_nguoi_dung) AS de_thi,
                    (SELECT COUNT(*) FROM de_thi d     WHERE d.trang_thai = 'DA_DUYET' AND d.nguoi_tao = nd.ma_nguoi_dung) AS de_da_duyet
               FROM nguoi_dung nd
               LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
              WHERE nd.vai_tro = 'GIANG_VIEN'
              ORDER BY hoc_phan DESC, cau_hoi DESC, nd.ho_ten`,
        );
        const [courses] = await db.query(
            `SELECT hp.ma_hoc_phan, hp.ma_hoc_phan_code, hp.ten_hoc_phan, hp.trang_thai, dv.ten_don_vi,
                    (SELECT GROUP_CONCAT(gv.ho_ten ORDER BY gv.ho_ten SEPARATOR ', ')
                       FROM phan_cong_giang_day pc JOIN nguoi_dung gv ON gv.ma_nguoi_dung = pc.ma_nguoi_dung
                      WHERE pc.ma_hoc_phan = hp.ma_hoc_phan) AS giang_vien,
                    COALESCE(q.tong, 0) AS cau_hoi,
                    COALESCE(q.de, 0)   AS de,
                    COALESCE(q.tb, 0)   AS trung_binh,
                    COALESCE(q.kho, 0)  AS kho,
                    (SELECT COUNT(*) FROM ma_tran_de m WHERE m.ma_hoc_phan = hp.ma_hoc_phan) AS ma_tran,
                    (SELECT COUNT(*) FROM de_thi d     WHERE d.ma_hoc_phan = hp.ma_hoc_phan) AS de_thi,
                    (SELECT COUNT(*) FROM de_thi d     WHERE d.ma_hoc_phan = hp.ma_hoc_phan AND d.trang_thai = 'DA_DUYET') AS de_da_duyet
               FROM hoc_phan hp
               LEFT JOIN don_vi dv ON dv.ma_don_vi = hp.ma_don_vi
               LEFT JOIN (
                    SELECT ma_hoc_phan, COUNT(*) AS tong,
                           SUM(muc_do_kho = 'DE') AS de,
                           SUM(muc_do_kho = 'TRUNG_BINH') AS tb,
                           SUM(muc_do_kho = 'KHO') AS kho
                      FROM cau_hoi WHERE trang_thai = 'HOAT_DONG'
                     GROUP BY ma_hoc_phan
               ) q ON q.ma_hoc_phan = hp.ma_hoc_phan
              ORDER BY cau_hoi DESC, hp.ma_hoc_phan_code`,
        );
        const [topUsed] = await db.query(
            `SELECT q.ma_cau_hoi_code, q.noi_dung_cau_hoi, q.muc_do_kho, q.so_lan_su_dung,
                    hp.ma_hoc_phan_code
               FROM cau_hoi q
               JOIN hoc_phan hp ON hp.ma_hoc_phan = q.ma_hoc_phan
              WHERE q.so_lan_su_dung > 0
              ORDER BY q.so_lan_su_dung DESC, q.ma_cau_hoi_code
              LIMIT 10`,
        );
        const toMap = (rows) => Object.fromEntries(rows.map((r) => [r.k, Number(r.n)]));
        res.json({
            success: true,
            overview: num(overview, true),
            questionsByLevel: toMap(byLevel),
            questionsByType: toMap(byType),
            examsByMonth: byMonth.map((r) => ({ thang: r.k, so_de: Number(r.n) })),
            lecturers: lecturers.map((r) => num(r)),
            courses: courses.map((r) => num(r)),
            topUsed: topUsed.map((r) => ({ ...r, so_lan_su_dung: Number(r.so_lan_su_dung) })),
        });
    } catch (err) {
        console.error("GET /api/admin/reports:", err);
        fail(res, 500, "Không tải được số liệu thống kê.");
    }
});

module.exports = router;
