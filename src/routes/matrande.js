/* routes/matrande.js — Ma trận đề phía giảng viên (CHỈ XEM)
   Ma trận do quản trị viên import (routes/admin-matran.js) cho học phần được phân công.
   Giảng viên chỉ xem ma trận đang áp dụng / đã lưu trữ, kiểm tra ngân hàng có đủ câu
   cho từng ô, tải file ma trận và sinh đề từ ma trận ở trang Sinh đề.

       GET /api/matrande                 danh sách ma trận (không gồm bản nháp)
       GET /api/matrande/:id             một ma trận
       GET /api/matrande/:id/detail      chi tiết: ô, số câu khả dụng, câu ứng viên, đề đã sinh
       GET /api/matrande/:id/export      tải file Excel theo mẫu ma trận
       GET /api/matrande/availability    số câu HOAT_DONG theo chương – CĐR – mức độ
*/
const express = require("express");
const router = express.Router();
const db = require("../db");
const scope = require("../middleware/scope");
const matrixFile = require("../lib/matrix-file");

// Ma trận / học phần trong request phải thuộc giảng viên đang đăng nhập
router.use(
    scope.guard((req) => [
        ["matrix", scope.idAfter(req)],
        ["course", req.query?.courseId],
    ]),
);

const LEVELS = ["DE", "TRUNG_BINH", "KHO"];
const TYPES = ["NHIEU_LUA_CHON", "DUNG_SAI", "GHEP_HOP", "DIEN_KHUYET"];
const SAVE_STATUSES = ["NHAP", "DANG_SU_DUNG"];
const LEVEL_LABEL = { DE: "Dễ", TRUNG_BINH: "Trung bình", KHO: "Khó" };

const isPosInt = (v) => Number.isInteger(v) && v > 0;

function fail(res, status, message, errors) {
    return res
        .status(status)
        .json({ success: false, message, errors: errors || [] });
}

/* Các dòng của ma trận (liên kết chương – CĐR) kèm số câu HOAT_DONG theo mức độ */
async function getAvailability(conn, courseId, type) {
    const [rows] = await conn.query(
        `SELECT lk.ma_lien_ket            AS linkId,
                lk.ma_chuan_dau_ra        AS outcomeId,
                c.ma_chuong_code          AS chapterCode,
                c.ten_chuong              AS chapterName,
                cdr.ma_chuan_code         AS outcomeCode,
                cdr.noi_dung_chuan_dau_ra AS outcomeContent,
                COALESCE(q.so_de, 0)  AS so_de,
                COALESCE(q.so_tb, 0)  AS so_tb,
                COALESCE(q.so_kho, 0) AS so_kho
           FROM chuong_chuan_dau_ra lk
           JOIN chuong_kien_thuc c  ON c.ma_chuong = lk.ma_chuong
           JOIN chuan_dau_ra cdr    ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
           LEFT JOIN (
                SELECT ma_lien_ket_chuong_cdr,
                       SUM(muc_do_kho = 'DE')         AS so_de,
                       SUM(muc_do_kho = 'TRUNG_BINH') AS so_tb,
                       SUM(muc_do_kho = 'KHO')        AS so_kho
                  FROM cau_hoi
                 WHERE ma_hoc_phan = ?
                   AND trang_thai = 'HOAT_DONG'
                   -- ma trận BM04 chia theo CĐR × mức độ: đếm câu mọi loại hình trắc nghiệm
                 GROUP BY ma_lien_ket_chuong_cdr
           ) q ON q.ma_lien_ket_chuong_cdr = lk.ma_lien_ket
          WHERE lk.ma_hoc_phan = ?
            AND c.trang_thai = 'HOAT_DONG'
            AND cdr.trang_thai = 'HOAT_DONG'
          ORDER BY c.thu_tu_hien_thi, c.ma_chuong, cdr.thu_tu_hien_thi, cdr.ma_chuan_dau_ra`,
        [courseId, courseId],
    );
    return rows.map((r) => ({
        linkId: r.linkId,
        outcomeId: r.outcomeId,
        chapterCode: r.chapterCode,
        chapterName: r.chapterName,
        outcomeCode: r.outcomeCode,
        outcomeContent: r.outcomeContent,
        available: {
            DE: Number(r.so_de),
            TRUNG_BINH: Number(r.so_tb),
            KHO: Number(r.so_kho),
        },
    }));
}

/* Đọc ma trận (một hoặc tất cả) kèm các ô */
async function fetchBlueprints(conn, id = null, ownerId = null, opts = {}) {
    const where = [];
    const params = [];
    // Giảng viên: không thấy bản nháp, cũng không liệt kê ma trận tự lập khi sinh đề nhanh
    if (opts.publishedOnly) where.push("mt.trang_thai <> 'NHAP'");
    // Ẩn ma trận tự lập: sinh đề nhanh (TU_DONG) và ma trận giữa kỳ giảng viên tự lập (GIANG_VIEN,
    // quản lý ở trang Sinh đề); trang Ma trận đề chỉ có ma trận thi kết thúc học phần do quản trị viên import
    if (opts.hideAuto) where.push("mt.nguon NOT IN ('TU_DONG', 'GIANG_VIEN')");
    if (id) {
        where.push("mt.ma_ma_tran = ?");
        params.push(id);
    }
    if (ownerId) {
        // Học phần được phân công; ma trận giữa kỳ chỉ của chính giảng viên lập
        where.push(scope.COURSE_FILTER("hp.ma_hoc_phan"));
        where.push("(mt.nguon <> 'GIANG_VIEN' OR mt.nguoi_tao = ?)");
        params.push(ownerId, ownerId);
    }
    const [rows] = await conn.query(
        `SELECT mt.ma_ma_tran             AS id,
                mt.ten_ma_tran            AS name,
                mt.ma_hoc_phan            AS courseId,
                hp.ma_hoc_phan_code       AS courseCode,
                hp.ten_hoc_phan           AS courseName,
                mt.thoi_gian_lam_bai_phut AS durationMinutes,
                mt.tong_so_cau_muc_tieu   AS totalQuestions,
                mt.trang_thai             AS status,
                mt.nganh_ma_lop           AS classCode,
                mt.nguon                  AS source,
                mt.ngay_tao               AS createdAt,
                mt.ngay_cap_nhat          AS updatedAt,
                (SELECT COUNT(*) FROM de_thi d WHERE d.ma_ma_tran = mt.ma_ma_tran) AS examCount
           FROM ma_tran_de mt
           JOIN hoc_phan hp ON hp.ma_hoc_phan = mt.ma_hoc_phan
          ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
          ORDER BY mt.ngay_cap_nhat DESC, mt.ma_ma_tran DESC`,
        params,
    );
    if (!rows.length) return [];

    const [cells] = await conn.query(
        `SELECT ma_ma_tran, ma_lien_ket_chuong_cdr, dang_cau_hoi, muc_do_kho, so_cau_yeu_cau
           FROM chi_tiet_ma_tran
          WHERE ma_ma_tran IN (?)
          ORDER BY thu_tu_hien_thi, ma_chi_tiet`,
        [rows.map((r) => r.id)],
    );
    const byId = new Map(
        rows.map((r) => [
            String(r.id),
            {
                ...r,
                examCount: Number(r.examCount || 0),
                questionType: "NHIEU_LUA_CHON",
                cells: [],
            },
        ]),
    );
    cells.forEach((c) => {
        const bp = byId.get(String(c.ma_ma_tran));
        if (!bp) return;
        if (!bp.cells.length) bp.questionType = c.dang_cau_hoi;
        bp.cells.push({
            linkId: c.ma_lien_ket_chuong_cdr,
            difficulty: c.muc_do_kho,
            requiredCount: c.so_cau_yeu_cau,
        });
    });
    return [...byId.values()];
}

async function countExams(conn, matrixId) {
    const [rows] = await conn.query(
        "SELECT COUNT(*) AS n FROM de_thi WHERE ma_ma_tran = ?",
        [matrixId],
    );
    return Number(rows[0].n);
}

/* Kiểm tra nhanh route đã được gắn chưa: mở /api/matrande/ping trên trình duyệt */
router.get("/ping", (req, res) => {
    res.json({ success: true, message: "Route ma trận đề đang hoạt động." });
});

/* ---------------- Danh mục cho trang ---------------- */
router.get("/options/courses", async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT ma_hoc_phan AS id, ma_hoc_phan_code AS code, ten_hoc_phan AS name
               FROM hoc_phan
              WHERE trang_thai = 'HOAT_DONG' AND ${scope.COURSE_FILTER("ma_hoc_phan")}
              ORDER BY ma_hoc_phan_code`,
            [scope.uid(req)],
        );
        res.json({ success: true, courses: rows });
    } catch (err) {
        console.error("GET /api/matrande/options/courses:", err);
        fail(res, 500, "Không tải được danh sách học phần.");
    }
});

router.get("/availability", async (req, res) => {
    const courseId = Number(req.query.courseId);
    const type = req.query.type || "NHIEU_LUA_CHON";
    if (!isPosInt(courseId)) return fail(res, 400, "Thiếu mã học phần.");
    if (!TYPES.includes(type))
        return fail(res, 400, "Dạng câu hỏi không hợp lệ.");
    try {
        res.json({
            success: true,
            rows: await getAvailability(db, courseId, type),
        });
    } catch (err) {
        console.error("GET /api/matrande/availability:", err);
        fail(res, 500, "Không tải được số câu khả dụng.");
    }
});

/* Chi tiết ma trận: cấu hình, các dòng, câu hỏi ứng viên của từng ô và các đề đã sinh.
   Trả về null nếu không có ma trận. */
async function buildDetail(conn, id, opts = {}) {
    const [bp] = await fetchBlueprints(conn, id, null, opts);
    if (!bp) return null;

    // Ô ma trận tính theo CĐR (mẫu BM04): số câu khả dụng và câu ứng viên gồm MỌI chương của CĐR.
    // Dòng của ô (liên kết lưu ô) hiển thị tên các chương và tổng số câu của cả CĐR.
    const allRows = await getAvailability(conn, bp.courseId, bp.questionType);
    const rows = allRows;
    const byOutcome = new Map();
    rows.forEach((r) => {
        const k = String(r.outcomeId);
        if (!byOutcome.has(k)) byOutcome.set(k, { codes: [], names: [], available: { DE: 0, TRUNG_BINH: 0, KHO: 0 } });
        const g = byOutcome.get(k);
        g.codes.push(r.chapterCode);
        g.names.push(r.chapterName);
        LEVELS.forEach((l) => (g.available[l] += r.available[l]));
    });
    rows.forEach((r) => {
        const g = byOutcome.get(String(r.outcomeId));
        r.chapterCode = g.codes.join(", ");
        r.chapterName = g.names.join(", ");
        r.available = { ...g.available };
    });
    const outcomeOfLink = new Map(rows.map((r) => [String(r.linkId), String(r.outcomeId)]));
    const cellLinkOfOutcome = new Map();
    bp.cells.forEach((c) => {
        const o = outcomeOfLink.get(String(c.linkId));
        if (o && !cellLinkOfOutcome.has(o)) cellLinkOfOutcome.set(o, c.linkId);
    });
    // Mỗi CĐR một dòng: giữ dòng của liên kết lưu ô ma trận (CĐR chưa có ô thì dòng đầu tiên)
    const seenOutcome = new Set();
    const cellLinkSet = new Set(bp.cells.map((c) => String(c.linkId)));
    const outcomeRows = allRows.filter((r) => {
        const o = String(r.outcomeId);
        const isCell = cellLinkSet.has(String(r.linkId));
        if (cellLinkOfOutcome.has(o) ? !isCell : seenOutcome.has(o)) return false;
        seenOutcome.add(o);
        return true;
    });
    let questions = [];
    if (cellLinkOfOutcome.size) {
        const cellLinks = new Set([...cellLinkOfOutcome.values()].map(String));
        const linkIds = rows
            .filter((r) => cellLinkOfOutcome.has(String(r.outcomeId)))
            .map((r) => r.linkId);
        [questions] = await conn.query(
            `SELECT ma_cau_hoi             AS id,
                    ma_cau_hoi_code        AS code,
                    noi_dung_cau_hoi       AS content,
                    ma_lien_ket_chuong_cdr AS linkId,
                    muc_do_kho             AS difficulty,
                    so_lan_su_dung         AS usageCount
               FROM cau_hoi
              WHERE ma_hoc_phan = ?
                AND trang_thai = 'HOAT_DONG'
                AND ma_lien_ket_chuong_cdr IN (?)
              ORDER BY ma_cau_hoi_code`,
            [bp.courseId, linkIds],
        );
        // Gom câu về dòng của ô cùng CĐR
        questions.forEach((q) => {
            if (!cellLinks.has(String(q.linkId)))
                q.linkId = cellLinkOfOutcome.get(outcomeOfLink.get(String(q.linkId))) ?? q.linkId;
        });
    }
    const [exams] = await conn.query(
        `SELECT ma_de_thi AS id, ma_phien_ban AS versionCode, trang_thai AS status,
                thoi_diem_sinh_de AS generatedAt, thoi_diem_duyet AS approvedAt
           FROM de_thi
          WHERE ma_ma_tran = ?
          ORDER BY ma_de_thi`,
        [id],
    );

    // Câu hỏi của từng đề: ưu tiên bản chụp nội dung lúc sinh đề, không có thì lấy câu hỏi hiện tại
    const asJson = (value) => {
        if (value == null || typeof value === "object")
            return value ?? null;
        try {
            return JSON.parse(value);
        } catch {
            return null;
        }
    };
    const examQuestions = new Map(
        exams.map((exam) => [String(exam.id), []]),
    );
    if (exams.length) {
        const [items] = await conn.query(
            `SELECT ct.ma_de_thi, ct.thu_tu_cau_hoi, ct.ban_chup_noi_dung,
                    q.ma_cau_hoi_code, q.noi_dung_cau_hoi, q.dang_cau_hoi, q.muc_do_kho,
                    q.cac_lua_chon, q.dap_an
               FROM cau_hoi_trong_de ct
               JOIN cau_hoi q ON q.ma_cau_hoi = ct.ma_cau_hoi
              WHERE ct.ma_de_thi IN (?)
              ORDER BY ct.ma_de_thi, ct.thu_tu_cau_hoi`,
            [exams.map((exam) => exam.id)],
        );
        items.forEach((item) => {
            const snapshot = asJson(item.ban_chup_noi_dung) || {};
            examQuestions.get(String(item.ma_de_thi))?.push({
                order: item.thu_tu_cau_hoi,
                code: snapshot.ma_cau_hoi_code || item.ma_cau_hoi_code,
                content: snapshot.noi_dung_cau_hoi || item.noi_dung_cau_hoi,
                type: item.dang_cau_hoi,
                difficulty: item.muc_do_kho,
                options: asJson(snapshot.cac_lua_chon ?? item.cac_lua_chon),
                answer: asJson(snapshot.dap_an ?? item.dap_an),
            });
        });
    }
    exams.forEach((exam) => {
        exam.questions = examQuestions.get(String(exam.id)) || [];
    });

    return { matrix: bp, rows: outcomeRows, questions, exams };
}

/* Các dòng chương × CĐR kèm số câu theo mức độ, để xuất file theo mẫu */
async function exportRows(conn, bp) {
    const linkIds = [...new Set(bp.cells.map((c) => c.linkId))];
    if (!linkIds.length) return [];
    const [links] = await conn.query(
        `SELECT lk.ma_lien_ket AS linkId,
                -- Ô ma trận tính theo CĐR: ghi mọi chương của CĐR
                (SELECT GROUP_CONCAT(c2.ma_chuong_code ORDER BY c2.thu_tu_hien_thi SEPARATOR ', ')
                   FROM chuong_chuan_dau_ra l2 JOIN chuong_kien_thuc c2 ON c2.ma_chuong = l2.ma_chuong
                  WHERE l2.ma_chuan_dau_ra = lk.ma_chuan_dau_ra) AS chapterCode,
                (SELECT GROUP_CONCAT(c2.ten_chuong ORDER BY c2.thu_tu_hien_thi SEPARATOR ', ')
                   FROM chuong_chuan_dau_ra l2 JOIN chuong_kien_thuc c2 ON c2.ma_chuong = l2.ma_chuong
                  WHERE l2.ma_chuan_dau_ra = lk.ma_chuan_dau_ra) AS chapterName,
                cdr.ma_chuan_code AS outcomeCode, cdr.noi_dung_chuan_dau_ra AS outcomeContent
           FROM chuong_chuan_dau_ra lk
           JOIN chuan_dau_ra cdr   ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
          WHERE lk.ma_lien_ket IN (?)`,
        [linkIds],
    );
    const byLink = new Map(links.map((l) => [String(l.linkId), l]));
    const rows = [];
    const index = new Map();
    bp.cells.forEach((c) => {
        const key = String(c.linkId);
        if (!index.has(key)) {
            const l = byLink.get(key) || {};
            index.set(key, rows.length);
            rows.push({ ...l, counts: { DE: 0, TRUNG_BINH: 0, KHO: 0 } });
        }
        rows[index.get(key)].counts[c.difficulty] += Number(c.requiredCount);
    });
    return rows;
}

async function sendExport(res, conn, bp) {
    const rows = await exportRows(conn, bp);
    const buffer = matrixFile.buildExport(
        {
            courseCode: bp.courseCode,
            courseName: bp.courseName,
            name: bp.name,
            totalQuestions: bp.totalQuestions,
            durationMinutes: bp.durationMinutes,
            classCode: bp.classCode,
            questionType: bp.questionType,
        },
        rows,
    );
    const safe = `ma-tran-${bp.courseCode || "hp"}-${bp.id}`.replace(/[^\w.-]+/g, "_");
    res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${safe}.xlsx"`);
    res.send(buffer);
}

// Giảng viên không thấy bản nháp của quản trị viên
const PUBLISHED = { publishedOnly: true };
// Danh sách: không liệt kê ma trận tự lập khi "sinh đề nhanh" (vẫn xem / tải được theo mã)
const LISTED = { publishedOnly: true, hideAuto: true };

/* ---------------- Xem ma trận (giảng viên) ---------------- */

router.get("/", async (req, res) => {
    try {
        res.json({
            success: true,
            matrices: await fetchBlueprints(db, null, scope.uid(req), LISTED),
        });
    } catch (err) {
        console.error("GET /api/matrande:", err);
        fail(res, 500, "Không tải được danh sách ma trận.");
    }
});

router.get("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    try {
        const [bp] = await fetchBlueprints(db, id, null, PUBLISHED);
        if (!bp) return fail(res, 404, "Không tìm thấy ma trận.");
        res.json({ success: true, matrix: bp });
    } catch (err) {
        console.error("GET /api/matrande/:id:", err);
        fail(res, 500, "Không tải được ma trận.");
    }
});

router.get("/:id/detail", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    try {
        const detail = await buildDetail(db, id, PUBLISHED);
        if (!detail) return fail(res, 404, "Không tìm thấy ma trận.");
        res.json({ success: true, ...detail });
    } catch (err) {
        console.error("GET /api/matrande/:id/detail:", err);
        fail(res, 500, "Không tải được chi tiết ma trận.");
    }
});

router.get("/:id/export", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    try {
        const [bp] = await fetchBlueprints(db, id, null, PUBLISHED);
        if (!bp) return fail(res, 404, "Không tìm thấy ma trận.");
        await sendExport(res, db, bp);
    } catch (err) {
        console.error("GET /api/matrande/:id/export:", err);
        fail(res, 500, "Không xuất được file ma trận.");
    }
});

module.exports = router;
module.exports.helpers = {
    getAvailability,
    fetchBlueprints,
    buildDetail,
    countExams,
    sendExport,
    LEVELS,
    TYPES,
    LEVEL_LABEL,
};
