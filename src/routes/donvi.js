const express = require("express");
const router = express.Router();
const db = require("../db");

const TYPES = ["KHOA", "BO_MON"];
const STATUSES = ["HOAT_DONG", "NGUNG_HOAT_DONG"];

router.get("/", async (req, res) => {
    try {
        const { keyword = "", loai = "", trang_thai = "" } = req.query;
        const conditions = [];
        const params = [];
        if (keyword.trim()) {
            conditions.push("(dv.ten_don_vi LIKE ? OR cha.ten_don_vi LIKE ?)");
            params.push(`%${keyword.trim()}%`, `%${keyword.trim()}%`);
        }
        if (loai && TYPES.includes(loai)) {
            conditions.push("dv.loai_don_vi = ?");
            params.push(loai);
        }
        if (trang_thai && STATUSES.includes(trang_thai)) {
            conditions.push("dv.trang_thai = ?");
            params.push(trang_thai);
        }
        const where = conditions.length
            ? `WHERE ${conditions.join(" AND ")}`
            : "";
        const [rows] = await db.query(
            `SELECT dv.ma_don_vi, dv.ten_don_vi, dv.loai_don_vi,
                    dv.ma_don_vi_cap_tren, dv.trang_thai,
                    cha.ten_don_vi AS ten_don_vi_cap_tren,
                    COUNT(DISTINCT hp.ma_hoc_phan) AS so_hoc_phan,
                    COUNT(DISTINCT con.ma_don_vi) AS so_don_vi_con,
                    COUNT(DISTINCT gv.ma_nguoi_dung) AS so_giang_vien
             FROM don_vi dv
             LEFT JOIN don_vi cha ON cha.ma_don_vi = dv.ma_don_vi_cap_tren
             LEFT JOIN hoc_phan hp ON hp.ma_don_vi = dv.ma_don_vi
             LEFT JOIN don_vi con ON con.ma_don_vi_cap_tren = dv.ma_don_vi
             LEFT JOIN nguoi_dung gv ON gv.ma_don_vi = dv.ma_don_vi AND gv.vai_tro = 'GIANG_VIEN'
             ${where}
             GROUP BY dv.ma_don_vi, dv.ten_don_vi, dv.loai_don_vi,
                      dv.ma_don_vi_cap_tren, dv.trang_thai, cha.ten_don_vi
             ORDER BY FIELD(dv.loai_don_vi, 'KHOA', 'BO_MON'), dv.ten_don_vi`,
            params,
        );
        res.json({ success: true, units: rows });
    } catch (error) {
        console.error("GET /api/donvi:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải danh sách đơn vị.",
        });
    }
});

router.get("/options/parents", async (req, res) => {
    try {
        const [rows] = await db.query(
            "SELECT ma_don_vi, ten_don_vi FROM don_vi WHERE loai_don_vi = 'KHOA' AND trang_thai = 'HOAT_DONG' ORDER BY ten_don_vi",
        );
        res.json({ success: true, parents: rows });
    } catch (error) {
        console.error("GET /api/donvi/options/parents:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải danh sách khoa.",
        });
    }
});

router.get("/stats", async (req, res) => {
    try {
        const [[stats]] = await db.query(`
            SELECT COUNT(*) AS tong_so,
                   SUM(loai_don_vi = 'KHOA') AS so_khoa,
                   SUM(loai_don_vi = 'BO_MON') AS so_bo_mon,
                   SUM(trang_thai = 'HOAT_DONG') AS dang_hoat_dong
            FROM don_vi`);
        res.json({ success: true, stats });
    } catch (error) {
        console.error("GET /api/donvi/stats:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải thống kê đơn vị.",
        });
    }
});

function validate(body) {
    const ten = String(body.ten_don_vi || "").trim();
    const loai = body.loai_don_vi;
    const parent = body.ma_don_vi_cap_tren
        ? Number(body.ma_don_vi_cap_tren)
        : null;
    const trangThai = body.trang_thai || "HOAT_DONG";
    if (!ten) return "Vui lòng nhập tên đơn vị.";
    if (!TYPES.includes(loai)) return "Loại đơn vị không hợp lệ.";
    if (!STATUSES.includes(trangThai)) return "Trạng thái không hợp lệ.";
    if (loai === "KHOA" && parent) return "Khoa không được có đơn vị cấp trên.";
    if (loai === "BO_MON" && !parent)
        return "Vui lòng chọn khoa quản lý bộ môn.";
    if (parent && (!Number.isInteger(parent) || parent <= 0))
        return "Khoa cấp trên không hợp lệ.";
    return null;
}

router.post("/", async (req, res) => {
    const errorMessage = validate(req.body);
    if (errorMessage)
        return res.status(400).json({ success: false, message: errorMessage });
    const {
        ten_don_vi,
        loai_don_vi,
        ma_don_vi_cap_tren,
        trang_thai = "HOAT_DONG",
    } = req.body;
    try {
        if (ma_don_vi_cap_tren) {
            const [parents] = await db.query(
                "SELECT ma_don_vi FROM don_vi WHERE ma_don_vi = ? AND loai_don_vi = 'KHOA' AND trang_thai = 'HOAT_DONG'",
                [Number(ma_don_vi_cap_tren)],
            );
            if (!parents.length)
                return res.status(400).json({
                    success: false,
                    message:
                        "Khoa cấp trên không tồn tại hoặc đã ngừng hoạt động.",
                });
        }
        const [duplicate] = await db.query(
            "SELECT ma_don_vi FROM don_vi WHERE ten_don_vi = ? AND ((ma_don_vi_cap_tren IS NULL AND ? IS NULL) OR ma_don_vi_cap_tren = ?)",
            [
                ten_don_vi.trim(),
                ma_don_vi_cap_tren || null,
                ma_don_vi_cap_tren || null,
            ],
        );
        if (duplicate.length)
            return res.status(409).json({
                success: false,
                message: "Tên đơn vị đã tồn tại trong cùng cấp quản lý.",
            });
        const [result] = await db.query(
            "INSERT INTO don_vi (ten_don_vi, loai_don_vi, ma_don_vi_cap_tren, trang_thai) VALUES (?, ?, ?, ?)",
            [
                ten_don_vi.trim(),
                loai_don_vi,
                ma_don_vi_cap_tren || null,
                trang_thai,
            ],
        );
        res.status(201).json({
            success: true,
            message: "Thêm đơn vị thành công.",
            id: result.insertId,
        });
    } catch (error) {
        console.error("POST /api/donvi:", error);
        res.status(500).json({
            success: false,
            message: "Không thể thêm đơn vị.",
        });
    }
});

router.put("/:id", async (req, res) => {
    const id = Number(req.params.id);
    const errorMessage = validate(req.body);
    if (!Number.isInteger(id) || id <= 0)
        return res
            .status(400)
            .json({ success: false, message: "Mã đơn vị không hợp lệ." });
    if (errorMessage)
        return res.status(400).json({ success: false, message: errorMessage });
    const {
        ten_don_vi,
        loai_don_vi,
        ma_don_vi_cap_tren,
        trang_thai = "HOAT_DONG",
    } = req.body;
    if (Number(ma_don_vi_cap_tren) === id)
        return res.status(400).json({
            success: false,
            message: "Đơn vị không thể là cấp trên của chính nó.",
        });
    try {
        if (ma_don_vi_cap_tren) {
            const [parents] = await db.query(
                "SELECT ma_don_vi FROM don_vi WHERE ma_don_vi = ? AND loai_don_vi = 'KHOA' AND trang_thai = 'HOAT_DONG'",
                [Number(ma_don_vi_cap_tren)],
            );
            if (!parents.length)
                return res.status(400).json({
                    success: false,
                    message:
                        "Khoa cấp trên không tồn tại hoặc đã ngừng hoạt động.",
                });
        }
        if (loai_don_vi === "BO_MON") {
            const [[relations]] = await db.query(
                "SELECT COUNT(*) AS total FROM don_vi WHERE ma_don_vi_cap_tren = ?",
                [id],
            );
            if (Number(relations.total) > 0)
                return res.status(409).json({
                    success: false,
                    message:
                        "Không thể chuyển khoa thành bộ môn vì đơn vị này đang có bộ môn trực thuộc.",
                });
        }
        const [duplicate] = await db.query(
            "SELECT ma_don_vi FROM don_vi WHERE ten_don_vi = ? AND ma_don_vi <> ? AND ((ma_don_vi_cap_tren IS NULL AND ? IS NULL) OR ma_don_vi_cap_tren = ?)",
            [
                ten_don_vi.trim(),
                id,
                ma_don_vi_cap_tren || null,
                ma_don_vi_cap_tren || null,
            ],
        );
        if (duplicate.length)
            return res.status(409).json({
                success: false,
                message: "Tên đơn vị đã tồn tại trong cùng cấp quản lý.",
            });
        const [result] = await db.query(
            "UPDATE don_vi SET ten_don_vi = ?, loai_don_vi = ?, ma_don_vi_cap_tren = ?, trang_thai = ? WHERE ma_don_vi = ?",
            [
                ten_don_vi.trim(),
                loai_don_vi,
                ma_don_vi_cap_tren || null,
                trang_thai,
                id,
            ],
        );
        if (!result.affectedRows)
            return res
                .status(404)
                .json({ success: false, message: "Không tìm thấy đơn vị." });
        res.json({ success: true, message: "Cập nhật đơn vị thành công." });
    } catch (error) {
        console.error("PUT /api/donvi/:id:", error);
        res.status(500).json({
            success: false,
            message: "Không thể cập nhật đơn vị.",
        });
    }
});

router.patch("/:id/status", async (req, res) => {
    const id = Number(req.params.id);
    const { trang_thai } = req.body;
    if (!Number.isInteger(id) || id <= 0 || !STATUSES.includes(trang_thai))
        return res.status(400).json({
            success: false,
            message: "Thông tin trạng thái không hợp lệ.",
        });
    try {
        if (trang_thai === "NGUNG_HOAT_DONG") {
            const [[usage]] = await db.query(
                `
                SELECT
                  (SELECT COUNT(*) FROM don_vi WHERE ma_don_vi_cap_tren = ? AND trang_thai = 'HOAT_DONG') AS children,
                  (SELECT COUNT(*) FROM hoc_phan WHERE ma_don_vi = ? AND trang_thai = 'HOAT_DONG') AS courses`,
                [id, id],
            );
            if (Number(usage.children) || Number(usage.courses)) {
                return res.status(409).json({
                    success: false,
                    message:
                        "Đơn vị còn bộ môn hoặc học phần đang hoạt động. Hãy xử lý các mục liên quan trước.",
                });
            }
        }
        const [result] = await db.query(
            "UPDATE don_vi SET trang_thai = ? WHERE ma_don_vi = ?",
            [trang_thai, id],
        );
        if (!result.affectedRows)
            return res
                .status(404)
                .json({ success: false, message: "Không tìm thấy đơn vị." });
        res.json({
            success: true,
            message: "Cập nhật trạng thái đơn vị thành công.",
        });
    } catch (error) {
        console.error("PATCH /api/donvi/:id/status:", error);
        res.status(500).json({
            success: false,
            message: "Không thể cập nhật trạng thái đơn vị.",
        });
    }
});

module.exports = router;
