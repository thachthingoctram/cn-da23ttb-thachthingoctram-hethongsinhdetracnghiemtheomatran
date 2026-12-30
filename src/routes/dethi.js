/* routes/dethi.js — API cho trang Quản lý đề thi (cùng kiểu routes/matrande.js)
   Gắn trong file server:
       const deThiRoutes = require("./routes/dethi");
       app.use("/api/dethi", deThiRoutes);

   GET    /api/dethi/ping
   GET    /api/dethi              -> { success, exams }
   GET    /api/dethi/:id          -> { success, exam: { ..., questions } }
   PUT    /api/dethi/:id/status   body: { action: "archive" | "restore" }
   DELETE /api/dethi/:id
   DELETE /api/dethi/:id/batch     -> xóa cả đợt (đề gốc + các mã đề duyệt cùng lúc)

   Lưu đề ở trang Sinh đề = DUYỆT và CỐ ĐỊNH (trạng thái DA_DUYET, có thoi_diem_duyet).
   Nội dung câu hỏi đã được chụp lại lúc lưu nên sửa câu gốc không làm đổi đề.
   Đề đã duyệt chỉ xóa được trong DELETE_WINDOW_HOURS giờ đầu sau khi duyệt (sửa trường hợp duyệt
   nhầm), và xóa theo cả đợt. Quá thời hạn thì chỉ lưu trữ / khôi phục để truy vết.
*/
const express = require("express");
const router = express.Router();
const db = require("../db");
const scope = require("../middleware/scope");

// Đề thi trong request phải thuộc học phần của giảng viên đang đăng nhập
router.use(scope.guard((req) => [["exam", scope.idAfter(req)]]));

const isPosInt = (v) => Number.isInteger(v) && v > 0;

// Thời gian (giờ) sau khi duyệt mà giảng viên còn được xóa cả đợt đề
const DELETE_WINDOW_HOURS = 24;

/* Một đợt đề = các đề lưu trong cùng một lần "Duyệt và lưu":
   cùng ma trận, cùng tên đề, cùng thời điểm duyệt (tới phút). */
// Một đợt = cùng người duyệt, cùng ma trận, cùng tên đề, duyệt cùng một phút
// (một môn có nhiều giảng viên cùng dùng một ma trận thi kết thúc học phần)
const BATCH_KEY_SQL = `CONCAT_WS('|', d.ma_ma_tran, COALESCE(d.ten_de_thi, ''),
                                 DATE_FORMAT(d.thoi_diem_duyet, '%Y-%m-%d %H:%i'), COALESCE(d.nguoi_tao, 0))`;

function fail(res, status, message, errors) {
    return res
        .status(status)
        .json({ success: false, message, errors: errors || [] });
}

function asJson(value) {
    if (value == null || typeof value === "object") return value ?? null;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

/* Danh sách đề (hoặc một đề) kèm số câu theo mức độ */
async function fetchExams(conn, id = null, ownerId = null) {
    const [rows] = await conn.query(
        `SELECT d.ma_de_thi               AS id,
                d.ma_phien_ban            AS versionCode,
                d.ten_de_thi              AS examName,
                d.trang_thai              AS status,
                d.thoi_diem_sinh_de       AS generatedAt,
                d.thoi_diem_duyet         AS approvedAt,
                ${BATCH_KEY_SQL}          AS batchKey,
                (d.thoi_diem_duyet IS NOT NULL
                  AND d.thoi_diem_duyet > NOW() - INTERVAL ${DELETE_WINDOW_HOURS} HOUR) AS inDeleteWindow,
                DATE_ADD(d.thoi_diem_duyet, INTERVAL ${DELETE_WINDOW_HOURS} HOUR) AS deletableUntil,
                (SELECT COUNT(*) FROM de_thi d2
                  WHERE d2.ma_hoc_phan = d.ma_hoc_phan
                    AND CONCAT_WS('|', d2.ma_ma_tran, COALESCE(d2.ten_de_thi, ''),
                                  DATE_FORMAT(d2.thoi_diem_duyet, '%Y-%m-%d %H:%i'), COALESCE(d2.nguoi_tao, 0)) = ${BATCH_KEY_SQL}) AS batchSize,
                d.ma_ma_tran              AS matrixId,
                mt.ten_ma_tran            AS matrixName,
                mt.thoi_gian_lam_bai_phut AS durationMinutes,
                -- Loại kỳ thi: ma trận do giảng viên tự lập = thi giữa kỳ
                (CASE WHEN mt.nguon = 'GIANG_VIEN' THEN 'GIUA_KY' ELSE 'CUOI_KY' END) AS examKind,
                d.ma_hoc_phan             AS courseId,
                hp.ma_hoc_phan_code       AS courseCode,
                hp.ten_hoc_phan           AS courseName,
                nd.ho_ten                 AS creatorName,
                COALESCE(s.so_cau, 0)     AS questionCount,
                COALESCE(s.so_de, 0)      AS so_de,
                COALESCE(s.so_tb, 0)      AS so_tb,
                COALESCE(s.so_kho, 0)     AS so_kho
           FROM de_thi d
           JOIN ma_tran_de mt ON mt.ma_ma_tran = d.ma_ma_tran
           JOIN hoc_phan hp   ON hp.ma_hoc_phan = d.ma_hoc_phan
           LEFT JOIN nguoi_dung nd ON nd.ma_nguoi_dung = d.nguoi_tao
           LEFT JOIN (
                SELECT x.ma_de_thi,
                       COUNT(*)                     AS so_cau,
                       SUM(x.muc = 'DE')            AS so_de,
                       SUM(x.muc = 'TRUNG_BINH')    AS so_tb,
                       SUM(x.muc = 'KHO')           AS so_kho
                  FROM (
                        -- Mức độ lấy theo bản chụp lúc sinh đề, không theo câu hỏi hiện tại
                        SELECT ct.ma_de_thi,
                               COALESCE(JSON_UNQUOTE(JSON_EXTRACT(ct.ban_chup_noi_dung, '$.muc_do_kho')),
                                        q.muc_do_kho) AS muc
                          FROM cau_hoi_trong_de ct
                          JOIN cau_hoi q ON q.ma_cau_hoi = ct.ma_cau_hoi
                       ) x
                 GROUP BY x.ma_de_thi
           ) s ON s.ma_de_thi = d.ma_de_thi
          WHERE 1 = 1
            ${id ? "AND d.ma_de_thi = ?" : ""}
            ${ownerId ? "AND d.nguoi_tao = ?" : ""}
          ORDER BY d.ma_de_thi DESC`,
        [...(id ? [id] : []), ...(ownerId ? [ownerId] : [])],
    );
    return rows.map(({ so_de, so_tb, so_kho, inDeleteWindow, ...r }) => ({
        ...r,
        batchSize: Number(r.batchSize) || 1,
        // Còn trong thời hạn xóa (đề đã duyệt); máy chủ kiểm tra lại khi xóa
        canDeleteBatch: Boolean(Number(inDeleteWindow)),
        questionCount: Number(r.questionCount),
        levels: {
            DE: Number(so_de),
            TRUNG_BINH: Number(so_tb),
            KHO: Number(so_kho),
        },
    }));
}

/* Câu hỏi của một đề theo đúng thứ tự đã lưu.
   Ưu tiên bản chụp nội dung lúc sinh đề; đề cũ không có bản chụp thì lấy câu hỏi hiện tại. */
async function fetchQuestions(conn, examId) {
    const [items] = await conn.query(
        `SELECT ct.thu_tu_cau_hoi, ct.thu_tu_lua_chon, ct.ban_chup_noi_dung,
                q.ma_cau_hoi, q.ma_cau_hoi_code, q.noi_dung_cau_hoi, q.dang_cau_hoi,
                q.muc_do_kho, q.cac_lua_chon, q.dap_an, q.giai_thich,
                c.ten_chuong, cdr.ma_chuan_code
           FROM cau_hoi_trong_de ct
           JOIN cau_hoi q              ON q.ma_cau_hoi = ct.ma_cau_hoi
           JOIN chuong_chuan_dau_ra lk ON lk.ma_lien_ket = q.ma_lien_ket_chuong_cdr
           JOIN chuong_kien_thuc c     ON c.ma_chuong = lk.ma_chuong
           JOIN chuan_dau_ra cdr       ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
          WHERE ct.ma_de_thi = ?
          ORDER BY ct.thu_tu_cau_hoi`,
        [examId],
    );
    return items.map((it) => {
        const snap = asJson(it.ban_chup_noi_dung) || {};
        const order = asJson(it.thu_tu_lua_chon);
        return {
            order: it.thu_tu_cau_hoi,
            id: it.ma_cau_hoi,
            code: snap.ma_cau_hoi_code || it.ma_cau_hoi_code,
            content: snap.noi_dung_cau_hoi || it.noi_dung_cau_hoi,
            type: snap.dang_cau_hoi || it.dang_cau_hoi,
            difficulty: snap.muc_do_kho || it.muc_do_kho,
            options: asJson(snap.cac_lua_chon ?? it.cac_lua_chon),
            answer: asJson(snap.dap_an ?? it.dap_an),
            explanation: snap.giai_thich ?? it.giai_thich ?? null,
            optionOrder: Array.isArray(order) ? order.map(String) : null,
            chapterName: snap.ten_chuong ?? it.ten_chuong,
            outcomeCode: snap.ma_chuan_code ?? it.ma_chuan_code,
            fromSnapshot: Boolean(snap.noi_dung_cau_hoi),
        };
    });
}

/* Kiểm tra nhanh route đã được gắn chưa: mở /api/dethi/ping trên trình duyệt */
router.get("/ping", (req, res) => {
    res.json({
        success: true,
        message: "Route quản lý đề thi đang hoạt động.",
    });
});

router.get("/", async (req, res) => {
    try {
        res.json({
            success: true,
            exams: await fetchExams(db, null, scope.uid(req)),
        });
    } catch (err) {
        console.error("GET /api/dethi:", err);
        fail(res, 500, "Không tải được danh sách đề thi.");
    }
});

router.get("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã đề thi không hợp lệ.");
    try {
        const [exam] = await fetchExams(db, id);
        if (!exam) return fail(res, 404, "Không tìm thấy đề thi.");
        exam.questions = await fetchQuestions(db, id);
        // Các mã đề cùng đợt (đề gốc + mã đề hoán vị) để chuyển nhanh trên trang xem đề
        const [siblings] = await db.query(
            `SELECT d.ma_de_thi AS id, d.ma_phien_ban AS code, d.trang_thai AS status
               FROM de_thi d
              WHERE d.ma_hoc_phan = ? AND ${BATCH_KEY_SQL} = ?
              ORDER BY d.ma_phien_ban`,
            [exam.courseId, exam.batchKey],
        );
        exam.siblings = siblings.map((x) => ({ id: x.id, code: x.code, status: x.status }));
        // Thông tin in đầu đề theo mẫu ĐGMH_BM 6: Khoa, Bộ môn (từ đơn vị của học phần), nhóm/lớp (ghi trên ma trận)
        const [[org]] = await db.query(
            `SELECT dv.ten_don_vi AS unitName, dv.loai_don_vi AS unitType, cha.ten_don_vi AS parentName,
                    mt.nganh_ma_lop AS classCode
               FROM de_thi d
               JOIN hoc_phan hp ON hp.ma_hoc_phan = d.ma_hoc_phan
               LEFT JOIN don_vi dv ON dv.ma_don_vi = hp.ma_don_vi
               LEFT JOIN don_vi cha ON cha.ma_don_vi = dv.ma_don_vi_cap_tren
               LEFT JOIN ma_tran_de mt ON mt.ma_ma_tran = d.ma_ma_tran
              WHERE d.ma_de_thi = ?`,
            [id],
        );
        exam.facultyName = org ? (org.unitType === "KHOA" ? org.unitName : org.parentName) || "" : "";
        exam.departmentName = org && org.unitType === "BO_MON" ? org.unitName : "";
        exam.classCode = org?.classCode || "";
        res.json({ success: true, exam });
    } catch (err) {
        console.error("GET /api/dethi/:id:", err);
        fail(res, 500, "Không tải được đề thi.");
    }
});

/* Đổi trạng thái: lưu trữ / khôi phục */
router.put("/:id/status", async (req, res) => {
    const id = Number(req.params.id);
    const action = req.body?.action;
    if (!isPosInt(id)) return fail(res, 400, "Mã đề thi không hợp lệ.");
    try {
        const [exam] = await fetchExams(db, id);
        if (!exam) return fail(res, 404, "Không tìm thấy đề thi.");

        let sql;
        let message;
        if (action === "archive") {
            if (exam.status === "DA_LUU_TRU")
                return fail(res, 409, "Đề này đã được lưu trữ.");
            sql =
                "UPDATE de_thi SET trang_thai = 'DA_LUU_TRU' WHERE ma_de_thi = ?";
            message = `Đã lưu trữ đề ${exam.versionCode}.`;
        } else if (action === "restore") {
            if (exam.status !== "DA_LUU_TRU")
                return fail(res, 409, "Đề này không ở trạng thái lưu trữ.");
            sql = `UPDATE de_thi
                      SET trang_thai = IF(thoi_diem_duyet IS NULL, 'DA_SINH', 'DA_DUYET')
                    WHERE ma_de_thi = ?`;
            message = `Đã khôi phục đề ${exam.versionCode}.`;
        } else {
            return fail(res, 400, "Thao tác không hợp lệ.");
        }

        await db.query(sql, [id]);
        const [updated] = await fetchExams(db, id);
        res.json({ success: true, message, exam: updated });
    } catch (err) {
        console.error("PUT /api/dethi/:id/status:", err);
        fail(res, 500, "Không cập nhật được trạng thái đề thi.");
    }
});

router.delete("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã đề thi không hợp lệ.");

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [rows] = await conn.query(
            "SELECT ma_phien_ban, trang_thai FROM de_thi WHERE ma_de_thi = ? FOR UPDATE",
            [id],
        );
        if (!rows.length) {
            await conn.rollback();
            return fail(res, 404, "Không tìm thấy đề thi.");
        }
        if (rows[0].trang_thai === "DA_DUYET" || rows[0].trang_thai === "DA_LUU_TRU") {
            await conn.rollback();
            return fail(
                res,
                409,
                "Đề đã duyệt được cố định để truy vết nên không xóa được. Hãy lưu trữ đề nếu không dùng nữa.",
            );
        }
        const [used] = await conn.query(
            "SELECT ma_cau_hoi FROM cau_hoi_trong_de WHERE ma_de_thi = ?",
            [id],
        );
        // Các dòng cau_hoi_trong_de tự xóa theo (ON DELETE CASCADE)
        await conn.query("DELETE FROM de_thi WHERE ma_de_thi = ?", [id]);
        if (used.length) {
            // Trả lại số lần sử dụng; giữ nguyên ngay_cap_nhat vì nội dung câu hỏi không đổi
            await conn.query(
                `UPDATE cau_hoi
                    SET so_lan_su_dung = so_lan_su_dung - 1, ngay_cap_nhat = ngay_cap_nhat
                  WHERE so_lan_su_dung > 0 AND ma_cau_hoi IN (?)`,
                [used.map((u) => u.ma_cau_hoi)],
            );
        }
        await conn.commit();
        res.json({
            success: true,
            message: `Đã xóa đề ${rows[0].ma_phien_ban}.`,
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        console.error("DELETE /api/dethi/:id:", err);
        fail(res, 500, "Không xóa được đề thi.");
    } finally {
        conn.release();
    }
});

/* Xóa cả đợt đề (đề gốc + mã đề) trong thời hạn sau khi duyệt */
router.delete("/:id/batch", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã đề thi không hợp lệ.");

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [[exam]] = await conn.query(
            `SELECT d.ma_hoc_phan AS courseId, d.thoi_diem_duyet AS approvedAt,
                    ${BATCH_KEY_SQL} AS batchKey,
                    (d.thoi_diem_duyet > NOW() - INTERVAL ${DELETE_WINDOW_HOURS} HOUR) AS inWindow
               FROM de_thi d WHERE d.ma_de_thi = ? FOR UPDATE`,
            [id],
        );
        if (!exam) {
            await conn.rollback();
            return fail(res, 404, "Không tìm thấy đề thi.");
        }
        if (!exam.approvedAt || !Number(exam.inWindow)) {
            await conn.rollback();
            return fail(
                res,
                409,
                `Đã quá ${DELETE_WINDOW_HOURS} giờ kể từ khi duyệt nên không xóa được đợt đề này. Hãy lưu trữ nếu không dùng nữa.`,
            );
        }

        const [batch] = await conn.query(
            `SELECT d.ma_de_thi AS id, d.ma_phien_ban AS code
               FROM de_thi d
              WHERE d.ma_hoc_phan = ? AND ${BATCH_KEY_SQL} = ?
              FOR UPDATE`,
            [exam.courseId, exam.batchKey],
        );
        const ids = batch.map((b) => b.id);
        const [used] = await conn.query(
            "SELECT ma_cau_hoi AS qid, COUNT(*) AS n FROM cau_hoi_trong_de WHERE ma_de_thi IN (?) GROUP BY ma_cau_hoi",
            [ids],
        );
        // Lúc lưu: có đề gốc thì mỗi câu được cộng 1 lần cho cả đợt; đợt cũ không có đề gốc
        // thì cộng theo số mã đề chứa câu đó. Trừ lại đúng như vậy.
        const hasBase = batch.some((b) => /^GOC_/i.test(String(b.code)) || /^\d+01$/.test(String(b.code)));
        const byTimes = new Map();
        used.forEach((u) => {
            const times = hasBase ? 1 : Number(u.n);
            if (!byTimes.has(times)) byTimes.set(times, []);
            byTimes.get(times).push(u.qid);
        });

        // Các dòng cau_hoi_trong_de tự xóa theo (ON DELETE CASCADE)
        await conn.query("DELETE FROM de_thi WHERE ma_de_thi IN (?)", [ids]);
        for (const [times, qids] of byTimes) {
            await conn.query(
                `UPDATE cau_hoi
                    SET so_lan_su_dung = GREATEST(so_lan_su_dung - ?, 0), ngay_cap_nhat = ngay_cap_nhat
                  WHERE ma_cau_hoi IN (?)`,
                [times, qids],
            );
        }
        await conn.commit();
        res.json({
            success: true,
            message: `Đã xóa đợt đề gồm ${batch.length} đề: ${batch.map((b) => b.code).join(", ")}.`,
            deleted: ids,
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        console.error("DELETE /api/dethi/:id/batch:", err);
        fail(res, 500, "Không xóa được đợt đề.");
    } finally {
        conn.release();
    }
});

module.exports = router;
