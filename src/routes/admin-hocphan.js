/* routes/admin-hocphan.js — Quản trị viên quản lý học phần và phân công giảng viên phụ trách
   Gắn ở server.js: app.use("/api/admin/hocphan", requireApi(ADMIN), adminHocPhanRoutes)

       GET    /                 ?keyword=&ma_giang_vien=&trang_thai=
       GET    /options          giảng viên đang hoạt động + đơn vị đang hoạt động
       GET    /:id/catalog      chương, CĐR, liên kết chương – CĐR của học phần (chỉ xem)
       POST   /                 { ma_hoc_phan_code, ten_hoc_phan, giang_vien: [ma_nguoi_dung...], ma_don_vi?, mo_ta?, trang_thai? }
       PUT    /:id              như trên
       PATCH  /:id/status       { trang_thai }

   Một học phần do NHIỀU giảng viên dạy: phân công lưu ở bảng phan_cong_giang_day.
   Giảng viên được phân công xem ngân hàng câu hỏi của học phần, sinh đề thi kết thúc học phần
   từ ma trận quản trị viên import và tự lập ma trận thi giữa kỳ.
   Mã học phần là duy nhất trong toàn hệ thống (học phần dùng chung cho nhiều giảng viên).
*/
const express = require("express");
const router = express.Router();
const db = require("../db");
const scope = require("../middleware/scope");

const STATUSES = ["HOAT_DONG", "NGUNG_HOAT_DONG"];
const text = (v) => String(v ?? "").trim();
const isPosInt = (v) => Number.isInteger(v) && v > 0;

function fail(res, status, message, errors) {
    return res.status(status).json({ success: false, message, errors: errors || [] });
}

const COURSE_SQL = `
    SELECT hp.ma_hoc_phan, hp.ma_hoc_phan_code, hp.ten_hoc_phan, hp.mo_ta, hp.trang_thai,
           hp.ngay_tao, hp.ma_don_vi, dv.ten_don_vi,
           (SELECT GROUP_CONCAT(gv.ma_nguoi_dung ORDER BY gv.ho_ten SEPARATOR ',')
              FROM phan_cong_giang_day pc JOIN nguoi_dung gv ON gv.ma_nguoi_dung = pc.ma_nguoi_dung
             WHERE pc.ma_hoc_phan = hp.ma_hoc_phan) AS ds_ma_giang_vien,
           (SELECT GROUP_CONCAT(gv.ho_ten ORDER BY gv.ho_ten SEPARATOR ', ')
              FROM phan_cong_giang_day pc JOIN nguoi_dung gv ON gv.ma_nguoi_dung = pc.ma_nguoi_dung
             WHERE pc.ma_hoc_phan = hp.ma_hoc_phan) AS giang_vien,
           (SELECT COUNT(*) FROM chuong_kien_thuc c WHERE c.ma_hoc_phan = hp.ma_hoc_phan) AS so_chuong,
           (SELECT COUNT(*) FROM chuan_dau_ra o     WHERE o.ma_hoc_phan = hp.ma_hoc_phan) AS so_cdr,
           (SELECT COUNT(*) FROM cau_hoi q          WHERE q.ma_hoc_phan = hp.ma_hoc_phan) AS so_cau_hoi,
           (SELECT COUNT(*) FROM ma_tran_de m       WHERE m.ma_hoc_phan = hp.ma_hoc_phan) AS so_ma_tran,
           (SELECT COUNT(*) FROM ma_tran_de m       WHERE m.ma_hoc_phan = hp.ma_hoc_phan AND m.trang_thai = 'DANG_SU_DUNG') AS so_ma_tran_ap_dung,
           (SELECT COUNT(*) FROM de_thi d           WHERE d.ma_hoc_phan = hp.ma_hoc_phan) AS so_de_thi
      FROM hoc_phan hp
      LEFT JOIN don_vi dv     ON dv.ma_don_vi = hp.ma_don_vi`;

const NUM_FIELDS = ["so_chuong", "so_cdr", "so_cau_hoi", "so_ma_tran", "so_ma_tran_ap_dung", "so_de_thi"];
const shape = (r) => {
    const o = { ...r };
    NUM_FIELDS.forEach((k) => (o[k] = Number(o[k] || 0)));
    o.giang_vien_ids = String(o.ds_ma_giang_vien || "")
        .split(",")
        .filter(Boolean)
        .map(Number);
    delete o.ds_ma_giang_vien;
    o.so_giang_vien = o.giang_vien_ids.length;
    return o;
};

/* Danh sách giảng viên được gửi lên: mảng giang_vien (hoặc ma_giang_vien cũ, một người) */
function lecturerIdsOf(body) {
    const raw = Array.isArray(body?.giang_vien)
        ? body.giang_vien
        : body?.ma_giang_vien
          ? [body.ma_giang_vien]
          : [];
    return [...new Set(raw.map(Number).filter(isPosInt))];
}

async function saveLecturers(conn, courseId, ids) {
    await conn.query("DELETE FROM phan_cong_giang_day WHERE ma_hoc_phan = ?", [courseId]);
    if (ids.length)
        await conn.query("INSERT INTO phan_cong_giang_day (ma_hoc_phan, ma_nguoi_dung) VALUES ?", [
            ids.map((id) => [courseId, id]),
        ]);
}

async function validate(conn, body, courseId = 0) {
    const data = {
        code: text(body?.ma_hoc_phan_code),
        name: text(body?.ten_hoc_phan),
        description: text(body?.mo_ta),
        lecturerIds: lecturerIdsOf(body),
        unitId: body?.ma_don_vi ? Number(body.ma_don_vi) : null,
        status: body?.trang_thai || "HOAT_DONG",
    };
    const errors = [];
    if (!data.code) errors.push("Chưa nhập mã học phần.");
    else if (data.code.length > 50) errors.push("Mã học phần tối đa 50 ký tự.");
    if (!data.name) errors.push("Chưa nhập tên học phần.");
    else if (data.name.length > 255) errors.push("Tên học phần tối đa 255 ký tự.");
    if (!STATUSES.includes(data.status)) errors.push("Trạng thái không hợp lệ.");
    if (data.unitId !== null && !isPosInt(data.unitId)) errors.push("Đơn vị không hợp lệ.");
    if (errors.length) return { errors };

    if (data.lecturerIds.length) {
        const [lec] = await conn.query(
            "SELECT ma_nguoi_dung FROM nguoi_dung WHERE ma_nguoi_dung IN (?) AND vai_tro = 'GIANG_VIEN'",
            [data.lecturerIds],
        );
        if (lec.length !== data.lecturerIds.length) errors.push("Có giảng viên không tồn tại.");
    }
    const [dup] = await conn.query(
        "SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan_code = ? AND ma_hoc_phan <> ?",
        [data.code, courseId],
    );
    if (dup.length) errors.push(`Mã học phần ${data.code} đã có trong hệ thống.`);
    if (data.unitId) {
        const [unit] = await conn.query(
            "SELECT ma_don_vi FROM don_vi WHERE ma_don_vi = ? AND trang_thai = 'HOAT_DONG'",
            [data.unitId],
        );
        if (!unit.length) errors.push("Đơn vị không tồn tại hoặc đã ngừng hoạt động.");
    }
    return { errors, data };
}

router.get("/options", async (req, res) => {
    try {
        const [lecturers] = await db.query(
            `SELECT nd.ma_nguoi_dung, nd.ho_ten, nd.ten_dang_nhap, nd.ma_don_vi, dv.ten_don_vi
               FROM nguoi_dung nd LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
              WHERE nd.vai_tro = 'GIANG_VIEN' AND nd.trang_thai = 'HOAT_DONG'
              ORDER BY nd.ho_ten`,
        );
        const [units] = await db.query(
            `SELECT dv.ma_don_vi, dv.ten_don_vi, dv.loai_don_vi, cha.ten_don_vi AS ten_khoa
               FROM don_vi dv LEFT JOIN don_vi cha ON cha.ma_don_vi = dv.ma_don_vi_cap_tren
              WHERE dv.trang_thai = 'HOAT_DONG'
              ORDER BY FIELD(dv.loai_don_vi, 'KHOA', 'BO_MON'), dv.ten_don_vi`,
        );
        res.json({ success: true, lecturers, units });
    } catch (err) {
        console.error("GET /api/admin/hocphan/options:", err);
        fail(res, 500, "Không tải được danh mục.");
    }
});

router.get("/", async (req, res) => {
    try {
        const where = [];
        const params = [];
        const keyword = text(req.query.keyword);
        if (keyword) {
            where.push(`(hp.ma_hoc_phan_code LIKE ? OR hp.ten_hoc_phan LIKE ? OR EXISTS (
                SELECT 1 FROM phan_cong_giang_day pc JOIN nguoi_dung gv ON gv.ma_nguoi_dung = pc.ma_nguoi_dung
                 WHERE pc.ma_hoc_phan = hp.ma_hoc_phan AND gv.ho_ten LIKE ?))`);
            params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
        }
        const lecturerId = Number(req.query.ma_giang_vien);
        if (isPosInt(lecturerId)) {
            where.push("EXISTS (SELECT 1 FROM phan_cong_giang_day pc WHERE pc.ma_hoc_phan = hp.ma_hoc_phan AND pc.ma_nguoi_dung = ?)");
            params.push(lecturerId);
        }
        if (STATUSES.includes(req.query.trang_thai)) {
            where.push("hp.trang_thai = ?");
            params.push(req.query.trang_thai);
        }
        const [rows] = await db.query(
            `${COURSE_SQL} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
             ORDER BY hp.ma_hoc_phan_code`,
            params,
        );
        res.json({ success: true, courses: rows.map(shape) });
    } catch (err) {
        console.error("GET /api/admin/hocphan:", err);
        fail(res, 500, "Không tải được danh sách học phần.");
    }
});

router.get("/:id/catalog", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã học phần không hợp lệ.");
    try {
        const [[course]] = await db.query(`${COURSE_SQL} WHERE hp.ma_hoc_phan = ?`, [id]);
        if (!course) return fail(res, 404, "Không tìm thấy học phần.");
        const [chapters] = await db.query(
            `SELECT ma_chuong, ma_chuong_code, ten_chuong, trang_thai,
                    (SELECT COUNT(*) FROM cau_hoi q JOIN chuong_chuan_dau_ra l ON l.ma_lien_ket = q.ma_lien_ket_chuong_cdr
                      WHERE l.ma_chuong = c.ma_chuong) AS so_cau_hoi
               FROM chuong_kien_thuc c WHERE ma_hoc_phan = ?
              ORDER BY thu_tu_hien_thi, ma_chuong`,
            [id],
        );
        const [outcomes] = await db.query(
            `SELECT ma_chuan_dau_ra, ma_chuan_code, noi_dung_chuan_dau_ra, trang_thai
               FROM chuan_dau_ra WHERE ma_hoc_phan = ?
              ORDER BY thu_tu_hien_thi, ma_chuan_dau_ra`,
            [id],
        );
        const [links] = await db.query(
            `SELECT l.ma_lien_ket, c.ma_chuong_code, o.ma_chuan_code
               FROM chuong_chuan_dau_ra l
               JOIN chuong_kien_thuc c ON c.ma_chuong = l.ma_chuong
               JOIN chuan_dau_ra o     ON o.ma_chuan_dau_ra = l.ma_chuan_dau_ra
              WHERE l.ma_hoc_phan = ?
              ORDER BY c.thu_tu_hien_thi, o.thu_tu_hien_thi`,
            [id],
        );
        res.json({
            success: true,
            course: shape(course),
            chapters: chapters.map((c) => ({ ...c, so_cau_hoi: Number(c.so_cau_hoi || 0) })),
            outcomes,
            links,
        });
    } catch (err) {
        console.error("GET /api/admin/hocphan/:id/catalog:", err);
        fail(res, 500, "Không tải được chương và CĐR.");
    }
});

router.post("/", async (req, res) => {
    const conn = await db.getConnection();
    try {
        const { errors, data } = await validate(conn, req.body);
        if (errors.length) return fail(res, 400, errors[0], errors);
        await conn.beginTransaction();
        const [r] = await conn.query(
            `INSERT INTO hoc_phan (ma_don_vi, nguoi_tao, ma_hoc_phan_code, ten_hoc_phan, mo_ta, trang_thai)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [data.unitId, scope.uid(req) || null, data.code, data.name, data.description, data.status],
        );
        await saveLecturers(conn, r.insertId, data.lecturerIds);
        await conn.commit();
        res.status(201).json({
            success: true,
            message: data.lecturerIds.length
                ? `Đã thêm học phần và phân công ${data.lecturerIds.length} giảng viên.`
                : "Đã thêm học phần. Chưa phân công giảng viên nào.",
            id: r.insertId,
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        if (err.code === "ER_DUP_ENTRY") return fail(res, 409, "Mã học phần đã có trong hệ thống.");
        console.error("POST /api/admin/hocphan:", err);
        fail(res, 500, "Không thêm được học phần.");
    } finally {
        conn.release();
    }
});

router.put("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã học phần không hợp lệ.");
    const conn = await db.getConnection();
    try {
        const { errors, data } = await validate(conn, req.body, id);
        if (errors.length) return fail(res, 400, errors[0], errors);
        await conn.beginTransaction();
        const [r] = await conn.query(
            `UPDATE hoc_phan
                SET ma_don_vi = ?, ma_hoc_phan_code = ?, ten_hoc_phan = ?, mo_ta = ?, trang_thai = ?
              WHERE ma_hoc_phan = ?`,
            [data.unitId, data.code, data.name, data.description, data.status, id],
        );
        if (!r.affectedRows) {
            await conn.rollback();
            return fail(res, 404, "Không tìm thấy học phần.");
        }
        await saveLecturers(conn, id, data.lecturerIds);
        await conn.commit();
        res.json({ success: true, message: "Đã cập nhật học phần và phân công giảng viên." });
    } catch (err) {
        await conn.rollback().catch(() => {});
        if (err.code === "ER_DUP_ENTRY") return fail(res, 409, "Mã học phần đã có trong hệ thống.");
        console.error("PUT /api/admin/hocphan/:id:", err);
        fail(res, 500, "Không cập nhật được học phần.");
    } finally {
        conn.release();
    }
});

router.patch("/:id/status", async (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.trang_thai;
    if (!isPosInt(id) || !STATUSES.includes(status)) return fail(res, 400, "Trạng thái không hợp lệ.");
    try {
        const [r] = await db.query("UPDATE hoc_phan SET trang_thai = ? WHERE ma_hoc_phan = ?", [status, id]);
        if (!r.affectedRows) return fail(res, 404, "Không tìm thấy học phần.");
        res.json({
            success: true,
            message: status === "HOAT_DONG" ? "Đã kích hoạt học phần." : "Đã ngừng hoạt động học phần.",
        });
    } catch (err) {
        console.error("PATCH /api/admin/hocphan/:id/status:", err);
        fail(res, 500, "Không đổi được trạng thái học phần.");
    }
});

module.exports = router;
