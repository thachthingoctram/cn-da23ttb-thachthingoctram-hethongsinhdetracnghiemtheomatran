/* routes/sinhde.js — API cho trang Sinh đề thi (viết theo kiểu routes/matrande.js)
   Gắn trong file server:
       const sinhDeRoutes = require("./routes/sinhde");
       app.use("/api/sinhde", sinhDeRoutes);

   Dùng các bảng: ma_tran_de, chi_tiet_ma_tran, cau_hoi, de_thi, cau_hoi_trong_de.

   GET  /api/sinhde/ping
   GET  /api/sinhde/matrices          -> { success, matrices }   (chỉ ma trận DANG_SU_DUNG)
   POST /api/sinhde/generate          body: { matrixId, count, shuffleQuestions,
                                              shuffleOptions, preferLessUsed }
                                      -> { success, matrix, exams: [{ questions }] }
                                         CHƯA lưu vào CSDL, chỉ để xem trước.
   POST /api/sinhde/swap              body: { matrixId, questionId, excludeIds, shuffleOptions }
                                      -> { success, question }   (câu thay thế cùng ô ma trận)
   POST /api/sinhde/save              body: { matrixId, exams: [{ questions: [{ id, optionOrder }] }] }
                                      -> { success, message, exams: [{ id, versionCode }] }
   GET  /api/sinhde/exams             -> { success, total, exams }  (đề đã lưu gần đây)

   Giảng viên chỉ sinh đề từ ma trận do quản trị viên import (nguon = IMPORT, DANG_SU_DUNG)
   cho học phần mình phụ trách.
*/
const express = require("express");
const router = express.Router();
const db = require("../db");
const scope = require("../middleware/scope");
const picker = require("../lib/exam-picker");
const {
    cellKey,
    shuffle,
    buildOptionOrder,
    sanitizeOptionOrder,
    toClientQuestion,
} = picker;

// Ma trận / câu hỏi trong request phải thuộc giảng viên đang đăng nhập
router.use(
    scope.guard((req) => [
        ["matrix", req.body?.matrixId],
        ["matrix", req.query?.matrixId],
        ["question", req.body?.questionId],
        ["course", req.body?.courseId],
        ["course", req.query?.courseId],
        ["matrix", scope.idAfter(req, "midterm")],
    ]),
);

const LEVELS = ["DE", "TRUNG_BINH", "KHO"];
const LEVEL_LABEL = { DE: "Dễ", TRUNG_BINH: "Trung bình", KHO: "Khó" };
const MAX_EXAMS = 50; // số mã đề tối đa cho một lần sinh
// Lưu = DUYỆT và CỐ ĐỊNH đề (theo phiếu hướng dẫn mục 4.5): bản xem trước là đề chưa duyệt,
// sinh lại thoải mái; bấm Lưu thì đề chuyển "Đã duyệt", ghi thời điểm duyệt, chụp nội dung câu.
const SAVED_STATUS = "DA_DUYET";
// Ma trận đề thi (BM04) chỉ chia theo CĐR × mức độ, không chia theo loại hình trắc nghiệm:
// mỗi ô lấy câu của cả 4 loại (Nhiều lựa chọn, Đúng – Sai, Ghép hợp, Điền khuyết).
const ANY_TYPE = "*";
// Giảng viên có thể giới hạn loại hình khi sinh đề (vd. chỉ Nhiều lựa chọn)
const ALL_TYPES = ["NHIEU_LUA_CHON", "DUNG_SAI", "GHEP_HOP", "DIEN_KHUYET"];
// Đa số đề chỉ gồm câu nhiều lựa chọn; giảng viên chủ động chọn thêm loại hình khác khi cần
const DEFAULT_TYPES = ["NHIEU_LUA_CHON"];
// Đề thi kết thúc học phần (mẫu ĐGMH_BM 6 – đề thi trắc nghiệm) chỉ dùng câu nhiều lựa chọn;
// đề giữa kỳ được thêm Đúng – Sai, Ghép hợp, Điền khuyết.
const FINAL_TYPES = ["NHIEU_LUA_CHON"];
async function matrixKind(conn, matrixId) {
    const [[row]] = await conn.query(`SELECT ${KIND_SQL} AS kind FROM ma_tran_de mt WHERE mt.ma_ma_tran = ?`, [matrixId]);
    return row ? row.kind : null;
}
const typesForKind = (kind, types) => (kind === "GIUA_KY" ? types : FINAL_TYPES.slice());
function parseTypes(raw) {
    const list = Array.isArray(raw) ? raw.map(String).filter((t) => ALL_TYPES.includes(t)) : [];
    return list.length ? [...new Set(list)] : DEFAULT_TYPES.slice();
}

const isPosInt = (v) => Number.isInteger(v) && v > 0;

function fail(res, status, message, errors) {
    return res
        .status(status)
        .json({ success: false, message, errors: errors || [] });
}

/* Lỗi nghiệp vụ ném ra giữa giao dịch để rollback rồi mới trả lời */
class HttpError extends Error {
    constructor(status, message, errors) {
        super(message);
        this.status = status;
        this.errors = errors || [];
    }
}

/* Cột JSON: mysql2 thường trả sẵn object, nhưng có cấu hình trả chuỗi */
function asJson(value) {
    if (value == null || typeof value === "object") return value ?? null;
    try {
        return JSON.parse(value);
    } catch {
        return null;
    }
}

/* Người đang đăng nhập; chưa có đăng nhập thì tạm lấy người dùng hoạt động đầu tiên.
   Cột de_thi.nguoi_tao cho phép NULL nên không tìm thấy cũng vẫn lưu được. */
async function resolveUserId(req, conn) {
    const fromReq =
        req.session?.user?.ma_nguoi_dung ??
        req.session?.userId ??
        req.user?.ma_nguoi_dung ??
        req.user?.id ??
        null;
    if (fromReq) return fromReq;
    const [rows] = await conn.query(
        "SELECT ma_nguoi_dung FROM nguoi_dung WHERE trang_thai = 'HOAT_DONG' ORDER BY ma_nguoi_dung LIMIT 1",
    );
    return rows.length ? rows[0].ma_nguoi_dung : null;
}

/* ---------------- Ma trận dùng được để sinh đề ---------------- */
/* Trả về các ma trận DANG_SU_DUNG kèm từng ô: số câu cần và số câu ngân hàng đang có */
/* Hai loại ma trận:
   - Thi kết thúc học phần (CUOI_KY): quản trị viên import theo mẫu BM04, ô = CĐR × mức độ,
     dùng chung cho mọi giảng viên được phân công dạy học phần.
   - Thi giữa kỳ (GIUA_KY): giảng viên tự tích chọn chương và nhập số câu, ô = chương × mức độ
     (ma_tran_de.nguon = 'GIANG_VIEN', muc_dich = 'KIEM_TRA'); chỉ người lập thấy. */
const KIND_SQL = "(CASE WHEN mt.nguon = 'GIANG_VIEN' THEN 'GIUA_KY' ELSE 'CUOI_KY' END)";

async function fetchMatrices(conn, id = null, ownerId = null, types = DEFAULT_TYPES) {
    const [rows] = await conn.query(
        `SELECT mt.ma_ma_tran             AS id,
                mt.ten_ma_tran            AS name,
                mt.ma_hoc_phan            AS courseId,
                hp.ma_hoc_phan_code       AS courseCode,
                hp.ten_hoc_phan           AS courseName,
                mt.thoi_gian_lam_bai_phut AS durationMinutes,
                mt.tong_so_cau_muc_tieu   AS totalQuestions,
                mt.nguon                  AS source,
                ${KIND_SQL}               AS kind,
                mt.nguoi_tao              AS creatorId,
                mt.ngay_tao               AS createdAt,
                (SELECT COUNT(*) FROM de_thi d WHERE d.ma_ma_tran = mt.ma_ma_tran
                    ${ownerId ? "AND d.nguoi_tao = ?" : ""}) AS examCount
           FROM ma_tran_de mt
           JOIN hoc_phan hp ON hp.ma_hoc_phan = mt.ma_hoc_phan
          WHERE mt.trang_thai = 'DANG_SU_DUNG'
            ${id ? "AND mt.ma_ma_tran = ?" : ""}
            ${ownerId ? `AND ${scope.COURSE_FILTER("hp.ma_hoc_phan")} AND (mt.nguon <> 'GIANG_VIEN' OR mt.nguoi_tao = ?)` : ""}
            AND mt.nguon <> 'TU_DONG'
          ORDER BY hp.ma_hoc_phan_code, mt.ten_ma_tran, mt.ma_ma_tran`,
        [...(ownerId ? [ownerId] : []), ...(id ? [id] : []), ...(ownerId ? [ownerId, ownerId] : [])],
    );
    if (!rows.length) return [];

    const [cells] = await conn.query(
        `SELECT ct.ma_ma_tran             AS matrixId,
                ct.ma_lien_ket_chuong_cdr AS linkId,
                ct.dang_cau_hoi           AS type,
                ct.muc_do_kho             AS difficulty,
                ct.so_cau_yeu_cau         AS requiredCount,
                lk.ma_chuan_dau_ra        AS outcomeId,
                lk.ma_chuong              AS chapterId,
                c.ma_chuong_code          AS ownChapterCode,
                c.ten_chuong              AS ownChapterName,
                cdr.ma_chuan_code         AS outcomeCode,
                cdr.noi_dung_chuan_dau_ra AS outcomeContent,
                -- Ô ma trận tính theo CĐR (mẫu BM04): mọi chương của CĐR
                (SELECT GROUP_CONCAT(c2.ma_chuong_code ORDER BY c2.thu_tu_hien_thi SEPARATOR ', ')
                   FROM chuong_chuan_dau_ra l2 JOIN chuong_kien_thuc c2 ON c2.ma_chuong = l2.ma_chuong
                  WHERE l2.ma_chuan_dau_ra = lk.ma_chuan_dau_ra) AS chapterCode,
                (SELECT GROUP_CONCAT(c2.ten_chuong ORDER BY c2.thu_tu_hien_thi SEPARATOR ', ')
                   FROM chuong_chuan_dau_ra l2 JOIN chuong_kien_thuc c2 ON c2.ma_chuong = l2.ma_chuong
                  WHERE l2.ma_chuan_dau_ra = lk.ma_chuan_dau_ra) AS chapterName
           FROM chi_tiet_ma_tran ct
           JOIN chuong_chuan_dau_ra lk ON lk.ma_lien_ket = ct.ma_lien_ket_chuong_cdr
           JOIN chuong_kien_thuc c     ON c.ma_chuong = lk.ma_chuong
           JOIN chuan_dau_ra cdr       ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
          WHERE ct.ma_ma_tran IN (?)
            AND ct.so_cau_yeu_cau > 0
          ORDER BY ct.thu_tu_hien_thi, ct.ma_chi_tiet`,
        [rows.map((r) => r.id)],
    );

    // Số câu hoạt động theo CĐR × mức độ × loại hình (để lọc theo loại hình giảng viên chọn)
    const outcomeIdsAll = [...new Set(cells.map((c) => c.outcomeId))];
    const availMap = new Map();
    if (outcomeIdsAll.length) {
        const [avail] = await conn.query(
            `SELECT l2.ma_chuan_dau_ra AS outcomeId, q.muc_do_kho AS difficulty,
                    q.dang_cau_hoi AS type, COUNT(*) AS n
               FROM cau_hoi q
               JOIN chuong_chuan_dau_ra l2 ON l2.ma_lien_ket = q.ma_lien_ket_chuong_cdr
              WHERE q.trang_thai = 'HOAT_DONG' AND l2.ma_chuan_dau_ra IN (?)
              GROUP BY l2.ma_chuan_dau_ra, q.muc_do_kho, q.dang_cau_hoi`,
            [outcomeIdsAll],
        );
        avail.forEach((r) => {
            const k = `${r.outcomeId}|${r.difficulty}`;
            if (!availMap.has(k)) availMap.set(k, {});
            availMap.get(k)[r.type] = Number(r.n);
        });
    }

    // Ma trận giữa kỳ: số câu hoạt động theo chương × mức độ × loại hình
    const midIds = new Set(rows.filter((r) => r.kind === "GIUA_KY").map((r) => String(r.id)));
    const chapterIdsAll = [
        ...new Set(cells.filter((c) => midIds.has(String(c.matrixId))).map((c) => c.chapterId)),
    ];
    const availChapter = new Map();
    if (chapterIdsAll.length) {
        const [avail] = await conn.query(
            `SELECT l2.ma_chuong AS chapterId, q.muc_do_kho AS difficulty,
                    q.dang_cau_hoi AS type, COUNT(*) AS n
               FROM cau_hoi q
               JOIN chuong_chuan_dau_ra l2 ON l2.ma_lien_ket = q.ma_lien_ket_chuong_cdr
              WHERE q.trang_thai = 'HOAT_DONG' AND l2.ma_chuong IN (?)
              GROUP BY l2.ma_chuong, q.muc_do_kho, q.dang_cau_hoi`,
            [chapterIdsAll],
        );
        avail.forEach((r) => {
            const k = `${r.chapterId}|${r.difficulty}`;
            if (!availChapter.has(k)) availChapter.set(k, {});
            availChapter.get(k)[r.type] = Number(r.n);
        });
    }

    const byId = new Map(
        rows.map((r) => [
            String(r.id),
            { ...r, examCount: Number(r.examCount), cells: [] },
        ]),
    );
    cells.forEach((c) => {
        const m = byId.get(String(c.matrixId));
        if (!m) return;
        if (m.kind === "GIUA_KY") {
            // Ô ma trận giữa kỳ tính theo chương: mọi CĐR của chương
            const same = m.cells.find(
                (x) => String(x.chapterId) === String(c.chapterId) && x.difficulty === c.difficulty,
            );
            if (same) {
                same.requiredCount += Number(c.requiredCount);
                return;
            }
            m.cells.push({
                chapterId: c.chapterId,
                linkId: c.linkId,
                type: ANY_TYPE,
                difficulty: c.difficulty,
                requiredCount: Number(c.requiredCount),
                availableByType: availChapter.get(`${c.chapterId}|${c.difficulty}`) || {},
                chapterCode: c.ownChapterCode,
                chapterName: c.ownChapterName,
                outcomeCode: "",
                outcomeContent: c.ownChapterName,
                groupCode: c.ownChapterCode,
            });
            return;
        }
        // Ma trận cũ có thể có 2 ô cùng CĐR × dạng × mức độ ở 2 chương: gộp thành một ô theo CĐR
        const same = m.cells.find(
            (x) => String(x.outcomeId) === String(c.outcomeId) && x.difficulty === c.difficulty,
        );
        if (same) {
            same.requiredCount += Number(c.requiredCount);
            return;
        }
        m.cells.push({
            outcomeId: c.outcomeId,
            linkId: c.linkId,
            // Ma trận đề BM04 chỉ quy định CĐR × mức độ: ô nhận câu của MỌI loại hình trắc nghiệm
            type: ANY_TYPE,
            difficulty: c.difficulty,
            requiredCount: Number(c.requiredCount),
            availableByType: availMap.get(`${c.outcomeId}|${c.difficulty}`) || {},
            chapterCode: c.chapterCode,
            chapterName: c.chapterName,
            outcomeCode: c.outcomeCode,
            outcomeContent: c.outcomeContent,
            groupCode: c.outcomeCode,
        });
    });

    return [...byId.values()].map((m) => {
        m.cells.forEach((c) => {
            c.available = types.reduce((sum, t) => sum + (c.availableByType[t] || 0), 0);
        });
        const allocated = m.cells.reduce((s, c) => s + c.requiredCount, 0);
        const problems = [];
        if (!m.cells.length)
            problems.push("Ma trận chưa có ô nào được nhập số câu.");
        if (m.cells.length && allocated !== Number(m.totalQuestions)) {
            problems.push(
                `Tổng số câu trong các ô (${allocated}) khác tổng số câu của đề (${m.totalQuestions}).`,
            );
        }
        m.cells.forEach((c) => {
            if (c.requiredCount > c.available) {
                // Báo rõ chương nào, mức độ nào thiếu bao nhiêu câu
                const where =
                    m.kind === "GIUA_KY"
                        ? `Chương ${c.chapterCode}${c.chapterName ? ` (${c.chapterName})` : ""}`
                        : `CĐR ${c.groupCode}${c.chapterCode ? ` – chương ${c.chapterCode}` : ""}`;
                problems.push(
                    `${where}, mức ${LEVEL_LABEL[c.difficulty] || c.difficulty}: cần ${c.requiredCount} câu, ` +
                        `chỉ có ${c.available} câu (thiếu ${c.requiredCount - c.available}).`,
                );
            }
        });
        // Số mã đề tối đa mà không mã đề nào phải dùng lại câu của mã đề khác
        const maxDistinct = m.cells.length
            ? Math.min(
                  ...m.cells.map((c) =>
                      Math.floor(c.available / c.requiredCount),
                  ),
              )
            : 0;
        return {
            ...m,
            allocated,
            problems,
            ready: problems.length === 0,
            maxDistinct,
        };
    });
}

/* ---------------- Câu hỏi ứng viên ---------------- */
const QUESTION_COLUMNS = `ma_cau_hoi             AS id,
                          ma_cau_hoi_code        AS code,
                          noi_dung_cau_hoi       AS content,
                          ma_lien_ket_chuong_cdr AS linkId,
                          dang_cau_hoi           AS type,
                          muc_do_kho             AS difficulty,
                          cac_lua_chon           AS options,
                          dap_an                 AS answer,
                          giai_thich             AS explanation,
                          so_lan_su_dung         AS usageCount`;

function normalizeQuestion(q) {
    return {
        ...q,
        options: asJson(q.options),
        answer: asJson(q.answer),
        usageCount: Number(q.usageCount),
    };
}

/* Ô ma trận tính theo CĐR: câu hỏi ở bất kỳ chương nào của CĐR đều thuộc ô đó.
   Gắn chương thật của câu (để hiển thị / chụp đề) và đổi linkId của câu sang liên kết lưu ô
   ma trận cùng CĐR, nhờ vậy thuật toán chọn câu (lib/exam-picker.js) giữ nguyên. */
async function mapToCells(conn, matrix, questions) {
    if (!questions.length) return questions;
    const [links] = await conn.query(
        `SELECT lk.ma_lien_ket AS linkId, lk.ma_chuan_dau_ra AS outcomeId, lk.ma_chuong AS chapterId,
                c.ma_chuong_code AS chapterCode, c.ten_chuong AS chapterName, o.ma_chuan_code AS outcomeCode
           FROM chuong_chuan_dau_ra lk
           JOIN chuong_kien_thuc c ON c.ma_chuong = lk.ma_chuong
           JOIN chuan_dau_ra o     ON o.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
          WHERE lk.ma_hoc_phan = ?`,
        [matrix.courseId],
    );
    const info = new Map(links.map((l) => [String(l.linkId), l]));
    // Ô theo CĐR (thi kết thúc) hoặc theo chương (thi giữa kỳ)
    const byChapter = matrix.kind === "GIUA_KY";
    const groupOf = (x) => String(byChapter ? x.chapterId : x.outcomeId);
    const cellLink = new Map(matrix.cells.map((c) => [groupOf(c), c.linkId]));
    questions.forEach((q) => {
        const l = info.get(String(q.linkId));
        if (!l) return;
        q.chapterCode = l.chapterCode;
        q.chapterName = l.chapterName;
        q.ownOutcomeCode = l.outcomeCode; // CĐR thật của câu (ô giữa kỳ tính theo chương)
        q.linkId = cellLink.get(groupOf(l)) ?? q.linkId;
    });
    return questions;
}

const QUESTION_IN_OUTCOMES = `ma_lien_ket_chuong_cdr IN (
    SELECT ma_lien_ket FROM chuong_chuan_dau_ra WHERE ma_chuan_dau_ra IN (?))`;
const QUESTION_IN_CHAPTERS = `ma_lien_ket_chuong_cdr IN (
    SELECT ma_lien_ket FROM chuong_chuan_dau_ra WHERE ma_chuong IN (?))`;

/* Mọi câu HOAT_DONG khớp với các ô của ma trận, gom theo ô */
async function loadPool(conn, matrix, types = DEFAULT_TYPES) {
    const pool = new Map(
        matrix.cells.map((c) => [cellKey(c.linkId, c.type, c.difficulty), []]),
    );
    const byChapter = matrix.kind === "GIUA_KY";
    const groupIds = [...new Set(matrix.cells.map((c) => (byChapter ? c.chapterId : c.outcomeId)))];
    if (!groupIds.length) return pool;
    const [rows] = await conn.query(
        `SELECT ${QUESTION_COLUMNS}
           FROM cau_hoi
          WHERE ma_hoc_phan = ?
            AND trang_thai = 'HOAT_DONG'
            AND dang_cau_hoi IN (?)
            AND ${byChapter ? QUESTION_IN_CHAPTERS : QUESTION_IN_OUTCOMES}`,
        [matrix.courseId, types, groupIds],
    );
    const questions = await mapToCells(conn, matrix, rows.map(normalizeQuestion));
    questions.forEach((q) => pool.get(cellKey(q.linkId, ANY_TYPE, q.difficulty))?.push(q));
    return pool;
}

/* ================================================================
   ROUTES
   ================================================================ */

/* Kiểm tra nhanh route đã được gắn chưa: mở /api/sinhde/ping trên trình duyệt */
router.get("/ping", (req, res) => {
    res.json({ success: true, message: "Route sinh đề đang hoạt động." });
});

router.get("/matrices", async (req, res) => {
    try {
        res.json({
            success: true,
            matrices: await fetchMatrices(db, null, scope.uid(req)),
        });
    } catch (err) {
        console.error("GET /api/sinhde/matrices:", err);
        fail(res, 500, "Không tải được danh sách ma trận.");
    }
});

/* Sinh đề để xem trước, chưa ghi gì vào CSDL */
router.post("/generate", async (req, res) => {
    const matrixId = Number(req.body?.matrixId);
    const count = Number(req.body?.count);
    if (!isPosInt(matrixId)) return fail(res, 400, "Chưa chọn ma trận.");
    if (!isPosInt(count) || count > MAX_EXAMS) {
        return fail(
            res,
            400,
            `Số mã đề phải là số nguyên từ 1 đến ${MAX_EXAMS}.`,
        );
    }
    let types = parseTypes(req.body?.types);
    const opts = {
        shuffleQuestions: req.body?.shuffleQuestions !== false,
        shuffleOptions: req.body?.shuffleOptions !== false,
        preferLessUsed: req.body?.preferLessUsed !== false,
    };
    // Seed: cùng seed + cùng ngân hàng -> cùng kết quả (để kiểm thử / tái lập).
    // Không gửi seed thì tạo ngẫu nhiên và trả lại cho client.
    const rawSeed = req.body?.seed;
    const seed =
        rawSeed !== undefined && rawSeed !== null && String(rawSeed).trim() !== ""
            ? String(rawSeed).trim().slice(0, 64)
            : picker.randomSeed();
    try {
        types = typesForKind(await matrixKind(db, matrixId), types);
        const [matrix] = await fetchMatrices(db, matrixId, null, types);
        if (!matrix) {
            return fail(
                res,
                404,
                "Không tìm thấy ma trận, hoặc ma trận chưa ở trạng thái sẵn sàng.",
            );
        }
        if (!matrix.ready) {
            return fail(
                res,
                409,
                types.length < ALL_TYPES.length
                    ? "Ngân hàng không đủ câu thuộc các loại hình đã chọn để sinh đề theo ma trận."
                    : "Ma trận chưa dùng được để sinh đề.",
                matrix.problems,
            );
        }
        // Cách B: 1 đề gốc + `count` mã đề hoán vị từ đúng bộ câu của đề gốc
        if (!opts.shuffleQuestions && !opts.shuffleOptions) {
            return fail(res, 400, "Hãy bật ít nhất một kiểu trộn (thứ tự câu hỏi hoặc phương án) để tạo các mã đề hoán vị từ đề gốc.");
        }
        const pool = await loadPool(db, matrix, types);
        const exams = picker.generateBaseAndVariants(matrix, pool, count, opts, picker.makeRng(seed));
        // Kiểm tra lại từng bản theo ma trận trước khi trả về
        const problems = exams.flatMap((e) =>
            picker.checkExam(matrix, e.questions).map((m) => `${e.label}: ${m}`),
        );
        if (exams.length - 1 < count)
            problems.push(`Chỉ tạo được ${exams.length - 1} mã đề khác nhau từ đề gốc (đề quá ít câu để hoán vị).`);
        if (problems.length) return fail(res, 500, "Đề sinh ra không khớp ma trận.", problems);
        const reuse = await reuseStats(db, matrix.courseId, exams[0].questions);
        res.json({ success: true, matrix, exams, seed, reuse });
    } catch (err) {
        console.error("POST /api/sinhde/generate:", err);
        fail(res, 500, "Không sinh được đề.");
    }
});

/* ---------------- Thống kê câu trùng với các đề đã duyệt trước ----------------
   questions: câu của đề gốc đang xem trước [{ id, outcomeCode, difficulty }].
   Một "đợt" = các đề cùng ma trận, cùng tên đề, duyệt cùng một phút (đề gốc + các mã đề của
   một lần lưu), nên câu xuất hiện ở cả đề gốc lẫn mã đề chỉ tính 1 lần cho mỗi đợt. */
async function reuseStats(conn, courseId, questions) {
    const ids = [...new Set(questions.map((q) => Number(q.id)).filter(isPosInt))];
    const empty = { total: ids.length, reused: 0, fresh: ids.length, batches: [], byOutcome: [], questions: {} };
    if (!ids.length) return empty;
    const [rows] = await conn.query(
        `SELECT ct.ma_cau_hoi AS questionId, d.ma_ma_tran AS matrixId,
                COALESCE(d.ten_de_thi, mt.ten_ma_tran) AS examName,
                DATE_FORMAT(COALESCE(d.thoi_diem_duyet, d.thoi_diem_sinh_de), '%Y-%m-%d %H:%i') AS approvedAt,
                GROUP_CONCAT(DISTINCT d.ma_phien_ban ORDER BY d.ma_phien_ban SEPARATOR ', ') AS versions
           FROM cau_hoi_trong_de ct
           JOIN de_thi d     ON d.ma_de_thi = ct.ma_de_thi
           JOIN ma_tran_de mt ON mt.ma_ma_tran = d.ma_ma_tran
          WHERE d.ma_hoc_phan = ? AND d.trang_thai IN ('DA_DUYET', 'DA_LUU_TRU') AND ct.ma_cau_hoi IN (?)
          GROUP BY ct.ma_cau_hoi, d.ma_ma_tran, examName, approvedAt`,
        [courseId, ids],
    );
    const batches = new Map();
    const perQuestion = {};
    rows.forEach((r) => {
        const key = `${r.matrixId}|${r.examName}|${r.approvedAt}`;
        if (!batches.has(key))
            batches.set(key, { examName: r.examName, approvedAt: r.approvedAt, versionSet: new Set(), count: 0 });
        const b = batches.get(key);
        b.count += 1;
        String(r.versions || "").split(", ").filter(Boolean).forEach((v) => b.versionSet.add(v));
        (perQuestion[r.questionId] = perQuestion[r.questionId] || []).push(`${r.examName} (${r.approvedAt})`);
    });
    const reused = Object.keys(perQuestion).length;
    // Theo CĐR × mức độ: bao nhiêu câu của đề gốc đã từng ra đề
    const byOutcome = new Map();
    questions.forEach((q) => {
        const k = q.groupCode || q.outcomeCode || "?";
        if (!byOutcome.has(k)) byOutcome.set(k, { outcomeCode: k, total: 0, reused: 0, levels: {} });
        const g = byOutcome.get(k);
        const used = Boolean(perQuestion[q.id]);
        g.total += 1;
        if (used) g.reused += 1;
        const lv = (g.levels[q.difficulty] = g.levels[q.difficulty] || { total: 0, reused: 0 });
        lv.total += 1;
        if (used) lv.reused += 1;
    });
    return {
        total: ids.length,
        reused,
        fresh: ids.length - reused,
        batches: [...batches.values()]
            .map(({ versionSet, ...b }) => ({ ...b, versions: [...versionSet].sort().join(", ") }))
            .sort((a, b) => b.count - a.count || String(b.approvedAt).localeCompare(a.approvedAt)),
        byOutcome: [...byOutcome.values()].sort((a, b) => a.outcomeCode.localeCompare(b.outcomeCode)),
        questions: Object.fromEntries(Object.entries(perQuestion).map(([id, list]) => [id, list])),
    };
}

/* Tính lại thống kê trùng (sau khi đổi câu ở bản xem trước) */
router.post("/reuse", async (req, res) => {
    const matrixId = Number(req.body?.matrixId);
    const questions = Array.isArray(req.body?.questions) ? req.body.questions.slice(0, 500) : [];
    if (!isPosInt(matrixId)) return fail(res, 400, "Chưa chọn ma trận.");
    try {
        const [matrix] = await fetchMatrices(db, matrixId);
        if (!matrix) return fail(res, 404, "Không tìm thấy ma trận.");
        res.json({ success: true, reuse: await reuseStats(db, matrix.courseId, questions) });
    } catch (err) {
        console.error("POST /api/sinhde/reuse:", err);
        fail(res, 500, "Không thống kê được câu trùng.");
    }
});

/* Đổi một câu trong bản xem trước bằng câu khác cùng ô ma trận */
router.post("/swap", async (req, res) => {
    const matrixId = Number(req.body?.matrixId);
    const questionId = Number(req.body?.questionId);
    const excludeIds = (
        Array.isArray(req.body?.excludeIds) ? req.body.excludeIds : []
    )
        .map(Number)
        .filter(isPosInt);
    if (!isPosInt(matrixId) || !isPosInt(questionId)) {
        return fail(res, 400, "Thiếu mã ma trận hoặc mã câu hỏi.");
    }
    let types = parseTypes(req.body?.types);
    try {
        types = typesForKind(await matrixKind(db, matrixId), types);
        const [matrix] = await fetchMatrices(db, matrixId, null, types);
        if (!matrix) return fail(res, 404, "Không tìm thấy ma trận.");

        const [current] = await db.query(
            `SELECT ma_lien_ket_chuong_cdr AS linkId, dang_cau_hoi AS type, muc_do_kho AS difficulty
               FROM cau_hoi WHERE ma_cau_hoi = ? AND ma_hoc_phan = ?`,
            [questionId, matrix.courseId],
        );
        if (!current.length)
            return fail(res, 404, "Không tìm thấy câu hỏi cần đổi.");
        const [mapped] = await mapToCells(db, matrix, [{ ...current[0] }]);
        const { linkId, type, difficulty } = mapped;
        const cell = matrix.cells.find(
            (c) =>
                String(c.linkId) === String(linkId) &&
                c.difficulty === difficulty,
        );
        if (!cell)
            return fail(res, 409, "Câu hỏi này không thuộc ô nào của ma trận.");

        const pool = await loadPool(db, matrix, types);
        const skip = new Set([questionId, ...excludeIds]);
        const candidates = (
            pool.get(cellKey(linkId, ANY_TYPE, difficulty)) || []
        ).filter((q) => !skip.has(Number(q.id)));
        if (!candidates.length) {
            return fail(
                res,
                409,
                "Ô này không còn câu hỏi nào khác trong ngân hàng để đổi.",
            );
        }
        const least = Math.min(...candidates.map((q) => q.usageCount));
        const [chosen] = shuffle(
            candidates.filter((q) => q.usageCount === least),
        );
        // Cách B: câu mới dùng cho đề gốc (phương án giữ nguyên) và mọi mã đề hoán vị
        // (mỗi mã đề một thứ tự phương án riêng)
        const variants = Math.min(MAX_EXAMS, Math.max(0, Number(req.body?.variants) || 0));
        const shuffleOpts = req.body?.shuffleOptions !== false;
        res.json({
            success: true,
            question: toClientQuestion(chosen, cell, buildOptionOrder(chosen, false)),
            optionOrders: Array.from({ length: variants }, () => buildOptionOrder(chosen, shuffleOpts)),
        });
    } catch (err) {
        console.error("POST /api/sinhde/swap:", err);
        fail(res, 500, "Không đổi được câu hỏi.");
    }
});

/* Lưu các mã đề đã xem trước. Server kiểm tra lại từng đề theo đúng ma trận. */
router.post("/save", async (req, res) => {
    const matrixId = Number(req.body?.matrixId);
    const exams = Array.isArray(req.body?.exams) ? req.body.exams : [];
    const examName = String(req.body?.examName ?? "").replace(/\s+/g, " ").trim();
    if (!isPosInt(matrixId)) return fail(res, 400, "Chưa chọn ma trận.");
    if (!examName) return fail(res, 400, "Hãy nhập tên đề thi.");
    if (examName.length > 200) return fail(res, 400, "Tên đề thi tối đa 200 ký tự.");
    if (!exams.length || exams.length > MAX_EXAMS + 1) {
        return fail(res, 400, `Mỗi lần lưu 1 đề gốc và tối đa ${MAX_EXAMS} mã đề.`);
    }
    // Cách B: bản đầu là đề gốc, các bản sau phải cùng đúng bộ câu của đề gốc
    const hasBase = Boolean(exams[0]?.isBase);

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();

        // Khóa ma trận để hai người lưu cùng lúc không trùng mã phiên bản
        await conn.query(
            "SELECT ma_ma_tran FROM ma_tran_de WHERE ma_ma_tran = ? FOR UPDATE",
            [matrixId],
        );
        const [matrix] = await fetchMatrices(conn, matrixId, null, ALL_TYPES);
        if (!matrix) {
            throw new HttpError(
                404,
                "Không tìm thấy ma trận, hoặc ma trận chưa ở trạng thái sẵn sàng.",
            );
        }
        if (!matrix.ready) {
            throw new HttpError(
                409,
                "Ma trận chưa dùng được để sinh đề.",
                matrix.problems,
            );
        }

        // Đọc lại câu hỏi từ CSDL, không tin nội dung do trình duyệt gửi lên
        const parsed = exams.map((e) =>
            (Array.isArray(e?.questions) ? e.questions : []).map((q) => ({
                id: Number(q?.id),
                optionOrder: q?.optionOrder,
            })),
        );
        const allIds = [
            ...new Set(
                parsed
                    .flat()
                    .map((q) => q.id)
                    .filter(isPosInt),
            ),
        ];
        if (!allIds.length) throw new HttpError(400, "Đề chưa có câu hỏi nào.");
        const [rows] = await conn.query(
            `SELECT ${QUESTION_COLUMNS}
               FROM cau_hoi
              WHERE ma_hoc_phan = ? AND trang_thai = 'HOAT_DONG' AND ma_cau_hoi IN (?)`,
            [matrix.courseId, allIds],
        );
        const byId = new Map(
            (await mapToCells(conn, matrix, rows.map(normalizeQuestion))).map((q) => [Number(q.id), q]),
        );

        const need = new Map(
            matrix.cells.map((c) => [
                cellKey(c.linkId, c.type, c.difficulty),
                c,
            ]),
        );
        const errors = [];
        const labelOf = (i) => (hasBase ? (i ? `Mã đề ${String(i).padStart(2, "0")}` : "Đề gốc") : `Mã đề ${i + 1}`);
        if (hasBase) {
            const baseSet = [...new Set(parsed[0].map((q) => q.id))].sort().join(",");
            parsed.slice(1).forEach((list, i) => {
                if ([...new Set(list.map((q) => q.id))].sort().join(",") !== baseSet)
                    errors.push(`${labelOf(i + 1)}: bộ câu hỏi khác đề gốc (mã đề phải hoán vị đúng các câu của đề gốc).`);
            });
        }
        parsed.forEach((list, i) => {
            const label = labelOf(i);
            const ids = list.map((q) => q.id);
            if (new Set(ids).size !== ids.length) {
                return errors.push(`${label}: có câu hỏi bị lặp.`);
            }
            const missing = ids.filter((id) => !byId.has(id));
            if (missing.length) {
                return errors.push(
                    `${label}: ${missing.length} câu không còn hoạt động hoặc không thuộc học phần.`,
                );
            }
            if (matrix.kind !== "GIUA_KY" && ids.some((id) => !FINAL_TYPES.includes(byId.get(id).type))) {
                return errors.push(`${label}: đề thi kết thúc học phần chỉ dùng câu trắc nghiệm nhiều lựa chọn.`);
            }
            const have = new Map();
            ids.forEach((id) => {
                const q = byId.get(id);
                const key = cellKey(q.linkId, ANY_TYPE, q.difficulty);
                have.set(key, (have.get(key) || 0) + 1);
            });
            const keys = new Set([...need.keys(), ...have.keys()]);
            keys.forEach((key) => {
                const cell = need.get(key);
                const want = cell ? cell.requiredCount : 0;
                const got = have.get(key) || 0;
                if (want === got) return;
                errors.push(
                    cell
                        ? `${label}: ô CĐR ${cell.outcomeCode} – ${LEVEL_LABEL[cell.difficulty]} cần ${want} câu nhưng đề có ${got}.`
                        : `${label}: có ${got} câu không thuộc ô nào của ma trận.`,
                );
            });
        });
        if (errors.length) {
            throw new HttpError(
                400,
                "Đề không khớp với ma trận nên chưa lưu.",
                errors,
            );
        }

        // Mã phiên bản tiếp theo của ma trận này
        const [existing] = await conn.query(
            "SELECT ma_phien_ban FROM de_thi WHERE ma_ma_tran = ?",
            [matrixId],
        );
        /* Mã đề dạng số theo từng lần duyệt (giống mã đề in trên đề thi thật):
           lần 1 -> 101 (đề gốc), 102, 103…; lần 2 -> 201, 202…  Chữ số đầu = lần duyệt,
           2 chữ số cuối = thứ tự trong lần đó. Đề gốc luôn có đuôi 01.
           (Mã cũ GOC_nn / PHIEN_BAN_nn của dữ liệu trước đây vẫn giữ nguyên.) */
        const used = new Set(existing.map((r) => String(r.ma_phien_ban)));
        const oldBatches = existing.filter((r) => /^GOC_/i.test(String(r.ma_phien_ban))).length;
        const numericBatch = existing.reduce((max, r) => {
            const m = /^(\d+)(\d{2})$/.exec(String(r.ma_phien_ban || ""));
            return m ? Math.max(max, Number(m[1])) : max;
        }, 0);
        const batchNo = Math.max(numericBatch, oldBatches) + 1;
        let seq = hasBase ? 0 : 1; // không có đề gốc thì các mã đề bắt đầu từ …02
        const nextCode = () => {
            let code;
            do {
                seq += 1;
                code = `${batchNo}${String(seq).padStart(2, "0")}`;
            } while (used.has(code));
            used.add(code);
            return code;
        };

        const userId = await resolveUserId(req, conn);
        const cellOf = need;
        const saved = [];
        // usage_count: +1 cho mỗi đề được duyệt có chứa câu (quy tắc trong lib/exam-picker.js, có kiểm thử)
        // Cách B: đề gốc và các mã đề cùng một bộ câu, dùng cho cùng một kỳ thi -> mỗi câu +1 một lần
        const useCount = picker.usageIncrements(
            (hasBase ? [parsed[0]] : parsed).map((list) => list.map((item) => item.id)),
        );
        for (const [index, list] of parsed.entries()) {
            const versionCode = nextCode();
            const [result] = await conn.query(
                `INSERT INTO de_thi
                    (ma_ma_tran, ma_hoc_phan, ma_phien_ban, ten_de_thi, trang_thai, thoi_diem_sinh_de, thoi_diem_duyet, nguoi_tao)
                 VALUES (?, ?, ?, ?, ?, NOW(), NOW(), ?)`,
                [matrixId, matrix.courseId, versionCode, examName, SAVED_STATUS, userId],
            );
            const values = list.map((item, i) => {
                const q = byId.get(item.id);
                const order = sanitizeOptionOrder(q, item.optionOrder);
                // Bản chụp nội dung lúc sinh đề: sửa câu hỏi về sau không làm đổi đề đã sinh
                const snapshot = {
                    ma_cau_hoi_code: q.code,
                    noi_dung_cau_hoi: q.content,
                    dang_cau_hoi: q.type,
                    muc_do_kho: q.difficulty,
                    cac_lua_chon: q.options,
                    dap_an: q.answer,
                    giai_thich: q.explanation,
                    ten_chuong: q.chapterName ?? cellOf.get(cellKey(q.linkId, ANY_TYPE, q.difficulty))?.chapterName ?? null,
                    ma_chuan_code:
                        q.ownOutcomeCode ||
                        cellOf.get(cellKey(q.linkId, ANY_TYPE, q.difficulty))?.outcomeCode ||
                        null,
                };
                return [
                    result.insertId,
                    matrix.courseId,
                    q.id,
                    i + 1,
                    order ? JSON.stringify(order) : null,
                    JSON.stringify(snapshot),
                ];
            });
            await conn.query(
                `INSERT INTO cau_hoi_trong_de
                    (ma_de_thi, ma_hoc_phan, ma_cau_hoi, thu_tu_cau_hoi, thu_tu_lua_chon, ban_chup_noi_dung)
                 VALUES ?`,
                [values],
            );
            saved.push({
                id: result.insertId,
                versionCode,
                isBase: hasBase && index === 0,
                questionCount: list.length,
            });
        }

        // Cộng số lần sử dụng; giữ nguyên ngay_cap_nhat vì nội dung câu hỏi không đổi
        const idsByTimes = new Map();
        useCount.forEach((times, id) => {
            if (!idsByTimes.has(times)) idsByTimes.set(times, []);
            idsByTimes.get(times).push(Number(id));
        });
        for (const [times, ids] of idsByTimes) {
            await conn.query(
                `UPDATE cau_hoi
                    SET so_lan_su_dung = so_lan_su_dung + ?, ngay_cap_nhat = ngay_cap_nhat
                  WHERE ma_cau_hoi IN (?)`,
                [times, ids],
            );
        }

        await conn.commit();
        res.status(201).json({
            success: true,
            message: hasBase
                ? `Đã duyệt và lưu ${saved.length} đề: mã ${saved[0].versionCode} (đề gốc)${saved.length > 1 ? `, ${saved.slice(1).map((s) => s.versionCode).join(", ")}` : ""}.`
                : `Đã duyệt và lưu ${saved.length} đề: mã ${saved.map((s) => s.versionCode).join(", ")}.`,
            exams: saved,
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        if (err instanceof HttpError)
            return fail(res, err.status, err.message, err.errors);
        console.error("POST /api/sinhde/save:", err);
        fail(res, 500, "Không lưu được đề thi.");
    } finally {
        conn.release();
    }
});

/* Đề đã lưu gần đây (lọc theo ma trận nếu có ?matrixId=) */
router.get("/exams", async (req, res) => {
    const matrixId = Number(req.query.matrixId);
    // Mỗi giảng viên chỉ thấy đề mình sinh (một môn có nhiều giảng viên)
    const where = `WHERE d.nguoi_tao = ?${isPosInt(matrixId) ? " AND d.ma_ma_tran = ?" : ""}`;
    const params = [scope.uid(req), ...(isPosInt(matrixId) ? [matrixId] : [])];
    try {
        const [exams] = await db.query(
            `SELECT d.ma_de_thi          AS id,
                    d.ma_phien_ban       AS versionCode,
                    COALESCE(d.ten_de_thi, mt.ten_ma_tran) AS examName,
                    d.trang_thai         AS status,
                    d.thoi_diem_sinh_de  AS generatedAt,
                    mt.ten_ma_tran       AS matrixName,
                    hp.ma_hoc_phan_code  AS courseCode,
                    (SELECT COUNT(*) FROM cau_hoi_trong_de ct WHERE ct.ma_de_thi = d.ma_de_thi) AS questionCount
               FROM de_thi d
               JOIN ma_tran_de mt ON mt.ma_ma_tran = d.ma_ma_tran
               JOIN hoc_phan hp   ON hp.ma_hoc_phan = d.ma_hoc_phan
               ${where}
              ORDER BY d.ma_de_thi DESC
              LIMIT 10`,
            params,
        );
        const [count] = await db.query(
            `SELECT COUNT(*) AS n FROM de_thi d ${where}`,
            params,
        );
        res.json({
            success: true,
            total: Number(count[0].n),
            exams: exams.map((e) => ({
                ...e,
                questionCount: Number(e.questionCount),
            })),
        });
    } catch (err) {
        console.error("GET /api/sinhde/exams:", err);
        fail(res, 500, "Không tải được danh sách đề thi.");
    }
});

/* ================================================================
   THI GIỮA KỲ: giảng viên tự tích chọn chương và nhập số câu Dễ / TB / Khó cho từng chương.
   Ma trận lưu trong ma_tran_de (nguon = 'GIANG_VIEN', muc_dich = 'KIEM_TRA'), ô ma trận lưu
   trong chi_tiet_ma_tran gắn với một liên kết chương – CĐR của chương; khi sinh đề ô được tính
   theo cả chương (mọi CĐR của chương). Chỉ giảng viên lập ma trận mới thấy, sửa, xoá.
   GET    /api/sinhde/courses                    học phần được phân công
   GET    /api/sinhde/midterm/chapters?courseId= chương + số câu có theo mức độ × loại hình
   GET    /api/sinhde/midterm/:id                ma trận giữa kỳ (để sửa)
   POST   /api/sinhde/midterm                    { courseId, name, durationMinutes, cells: [{ chapterId, difficulty, count }] }
   PUT    /api/sinhde/midterm/:id                như POST
   DELETE /api/sinhde/midterm/:id
   ================================================================ */
const MIDTERM_SOURCE = "GIANG_VIEN";

router.get("/courses", async (req, res) => {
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
        console.error("GET /api/sinhde/courses:", err);
        fail(res, 500, "Không tải được danh sách học phần.");
    }
});

router.get("/midterm/chapters", async (req, res) => {
    const courseId = Number(req.query.courseId);
    if (!isPosInt(courseId)) return fail(res, 400, "Chưa chọn học phần.");
    try {
        const [chapters] = await db.query(
            `SELECT c.ma_chuong AS id, c.ma_chuong_code AS code, c.ten_chuong AS name,
                    (SELECT GROUP_CONCAT(DISTINCT o.ma_chuan_code ORDER BY o.ma_chuan_code SEPARATOR ', ')
                       FROM chuong_chuan_dau_ra lk JOIN chuan_dau_ra o ON o.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
                      WHERE lk.ma_chuong = c.ma_chuong) AS outcomes
               FROM chuong_kien_thuc c
              WHERE c.ma_hoc_phan = ? AND c.trang_thai = 'HOAT_DONG'
              ORDER BY c.thu_tu_hien_thi, c.ma_chuong_code`,
            [courseId],
        );
        const [avail] = await db.query(
            `SELECT lk.ma_chuong AS chapterId, q.muc_do_kho AS difficulty, q.dang_cau_hoi AS type, COUNT(*) AS n
               FROM cau_hoi q
               JOIN chuong_chuan_dau_ra lk ON lk.ma_lien_ket = q.ma_lien_ket_chuong_cdr
              WHERE q.ma_hoc_phan = ? AND q.trang_thai = 'HOAT_DONG'
              GROUP BY lk.ma_chuong, q.muc_do_kho, q.dang_cau_hoi`,
            [courseId],
        );
        const byChapter = new Map(
            chapters.map((c) => [String(c.id), { ...c, available: { DE: {}, TRUNG_BINH: {}, KHO: {} } }]),
        );
        avail.forEach((a) => {
            const c = byChapter.get(String(a.chapterId));
            if (c && c.available[a.difficulty]) c.available[a.difficulty][a.type] = Number(a.n);
        });
        res.json({ success: true, chapters: [...byChapter.values()] });
    } catch (err) {
        console.error("GET /api/sinhde/midterm/chapters:", err);
        fail(res, 500, "Không tải được danh sách chương.");
    }
});

router.get("/midterm/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    try {
        const [[m]] = await db.query(
            `SELECT ma_ma_tran AS id, ma_hoc_phan AS courseId, ten_ma_tran AS name,
                    thoi_gian_lam_bai_phut AS durationMinutes, tong_so_cau_muc_tieu AS totalQuestions,
                    (SELECT COUNT(*) FROM de_thi d WHERE d.ma_ma_tran = mt.ma_ma_tran) AS examCount
               FROM ma_tran_de mt
              WHERE ma_ma_tran = ? AND nguon = ? AND trang_thai = 'DANG_SU_DUNG'`,
            [id, MIDTERM_SOURCE],
        );
        if (!m) return fail(res, 404, "Không tìm thấy ma trận giữa kỳ.");
        const [cells] = await db.query(
            `SELECT lk.ma_chuong AS chapterId, ct.muc_do_kho AS difficulty, SUM(ct.so_cau_yeu_cau) AS count
               FROM chi_tiet_ma_tran ct
               JOIN chuong_chuan_dau_ra lk ON lk.ma_lien_ket = ct.ma_lien_ket_chuong_cdr
              WHERE ct.ma_ma_tran = ?
              GROUP BY lk.ma_chuong, ct.muc_do_kho`,
            [id],
        );
        res.json({
            success: true,
            matrix: {
                ...m,
                examCount: Number(m.examCount),
                cells: cells.map((c) => ({ ...c, count: Number(c.count) })),
            },
        });
    } catch (err) {
        console.error("GET /api/sinhde/midterm/:id:", err);
        fail(res, 500, "Không tải được ma trận giữa kỳ.");
    }
});

/* Kiểm tra dữ liệu ma trận giữa kỳ; trả về { courseId, name, minutes, cells: [{ linkId, difficulty, count }] } */
async function readMidterm(conn, body) {
    const courseId = Number(body?.courseId);
    const name = String(body?.name ?? "").replace(/\s+/g, " ").trim();
    const minutes = Number(body?.durationMinutes);
    const raw = Array.isArray(body?.cells) ? body.cells : [];
    const errors = [];
    if (!isPosInt(courseId)) errors.push("Chưa chọn học phần.");
    if (!name) errors.push("Hãy đặt tên cho ma trận giữa kỳ.");
    if (name.length > 255) errors.push("Tên ma trận tối đa 255 ký tự.");
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 300)
        errors.push("Thời gian làm bài phải từ 5 đến 300 phút.");
    const cells = new Map();
    raw.forEach((c) => {
        const chapterId = Number(c?.chapterId);
        const difficulty = String(c?.difficulty || "");
        const count = Number(c?.count);
        if (!isPosInt(chapterId) || !LEVELS.includes(difficulty)) return;
        if (!Number.isInteger(count) || count < 0 || count > 200) {
            errors.push("Số câu mỗi ô phải là số nguyên từ 0 đến 200.");
            return;
        }
        if (count > 0) cells.set(`${chapterId}|${difficulty}`, { chapterId, difficulty, count });
    });
    const list = [...cells.values()];
    const total = list.reduce((s, c) => s + c.count, 0);
    if (!list.length) errors.push("Hãy tích ít nhất một chương và nhập số câu.");
    if (total > 200) errors.push("Một đề tối đa 200 câu.");
    if (errors.length) throw new HttpError(400, "Ma trận giữa kỳ chưa hợp lệ.", [...new Set(errors)]);

    // Mỗi chương gắn ô ma trận vào một liên kết chương – CĐR của chính chương đó
    const chapterIds = [...new Set(list.map((c) => c.chapterId))];
    const [links] = await conn.query(
        `SELECT c.ma_chuong AS chapterId, c.ma_chuong_code AS code, c.ma_hoc_phan AS courseId,
                c.trang_thai AS status, MIN(lk.ma_lien_ket) AS linkId
           FROM chuong_kien_thuc c
           LEFT JOIN chuong_chuan_dau_ra lk ON lk.ma_chuong = c.ma_chuong
          WHERE c.ma_chuong IN (?)
          GROUP BY c.ma_chuong, c.ma_chuong_code, c.ma_hoc_phan, c.trang_thai`,
        [chapterIds],
    );
    const info = new Map(links.map((l) => [Number(l.chapterId), l]));
    chapterIds.forEach((id) => {
        const l = info.get(id);
        if (!l || Number(l.courseId) !== courseId) errors.push("Có chương không thuộc học phần đã chọn.");
        else if (!l.linkId) errors.push(`Chương ${l.code} chưa gắn chuẩn đầu ra nên chưa có câu hỏi.`);
    });
    if (errors.length) throw new HttpError(400, "Ma trận giữa kỳ chưa hợp lệ.", [...new Set(errors)]);
    return {
        courseId,
        name,
        minutes,
        total,
        cells: list.map((c) => ({ ...c, linkId: info.get(c.chapterId).linkId })),
    };
}

async function insertMidterm(conn, data, userId) {
    const [r] = await conn.query(
        `INSERT INTO ma_tran_de
            (ma_hoc_phan, ten_ma_tran, thoi_gian_lam_bai_phut, tong_so_cau_muc_tieu, trang_thai, nguon, muc_dich, nguoi_tao)
         VALUES (?, ?, ?, ?, 'DANG_SU_DUNG', ?, 'KIEM_TRA', ?)`,
        [data.courseId, data.name, data.minutes, data.total, MIDTERM_SOURCE, userId],
    );
    await insertMidtermCells(conn, r.insertId, data);
    return r.insertId;
}

async function insertMidtermCells(conn, matrixId, data) {
    await conn.query(
        `INSERT INTO chi_tiet_ma_tran
            (ma_ma_tran, ma_hoc_phan, ma_lien_ket_chuong_cdr, dang_cau_hoi, muc_do_kho, so_cau_yeu_cau, thu_tu_hien_thi)
         VALUES ?`,
        [
            data.cells.map((c, i) => [
                matrixId,
                data.courseId,
                c.linkId,
                "NHIEU_LUA_CHON", // cột bắt buộc; ô giữa kỳ nhận mọi loại hình như ô BM04
                c.difficulty,
                c.count,
                i + 1,
            ]),
        ],
    );
}

router.post("/midterm", async (req, res) => {
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const data = await readMidterm(conn, req.body);
        const id = await insertMidterm(conn, data, scope.uid(req));
        await conn.commit();
        res.status(201).json({ success: true, message: `Đã lưu ma trận giữa kỳ "${data.name}".`, id });
    } catch (err) {
        await conn.rollback().catch(() => {});
        if (err instanceof HttpError) return fail(res, err.status, err.message, err.errors);
        console.error("POST /api/sinhde/midterm:", err);
        fail(res, 500, "Không lưu được ma trận giữa kỳ.");
    } finally {
        conn.release();
    }
});

router.put("/midterm/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        const [[m]] = await conn.query(
            `SELECT ma_hoc_phan AS courseId,
                    (SELECT COUNT(*) FROM de_thi d WHERE d.ma_ma_tran = mt.ma_ma_tran) AS examCount
               FROM ma_tran_de mt WHERE ma_ma_tran = ? AND nguon = ? AND trang_thai = 'DANG_SU_DUNG' FOR UPDATE`,
            [id, MIDTERM_SOURCE],
        );
        if (!m) throw new HttpError(404, "Không tìm thấy ma trận giữa kỳ.");
        const data = await readMidterm(conn, { ...req.body, courseId: m.courseId });
        let savedId = id;
        let message = `Đã cập nhật ma trận giữa kỳ "${data.name}".`;
        if (Number(m.examCount)) {
            // Đề đã duyệt vẫn trỏ tới ma trận cũ: lưu bản mới, ẩn bản cũ
            savedId = await insertMidterm(conn, data, scope.uid(req));
            await conn.query("UPDATE ma_tran_de SET trang_thai = 'DA_LUU_TRU' WHERE ma_ma_tran = ?", [id]);
            message = `Ma trận đã dùng cho đề đã duyệt nên được lưu thành bản mới "${data.name}"; đề cũ giữ nguyên.`;
        } else {
            await conn.query(
                `UPDATE ma_tran_de SET ten_ma_tran = ?, thoi_gian_lam_bai_phut = ?, tong_so_cau_muc_tieu = ?
                  WHERE ma_ma_tran = ?`,
                [data.name, data.minutes, data.total, id],
            );
            await conn.query("DELETE FROM chi_tiet_ma_tran WHERE ma_ma_tran = ?", [id]);
            await insertMidtermCells(conn, id, data);
        }
        await conn.commit();
        res.json({ success: true, message, id: savedId });
    } catch (err) {
        await conn.rollback().catch(() => {});
        if (err instanceof HttpError) return fail(res, err.status, err.message, err.errors);
        console.error("PUT /api/sinhde/midterm/:id:", err);
        fail(res, 500, "Không cập nhật được ma trận giữa kỳ.");
    } finally {
        conn.release();
    }
});

router.delete("/midterm/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    try {
        const [[m]] = await db.query(
            `SELECT ten_ma_tran AS name,
                    (SELECT COUNT(*) FROM de_thi d WHERE d.ma_ma_tran = mt.ma_ma_tran) AS examCount
               FROM ma_tran_de mt WHERE ma_ma_tran = ? AND nguon = ?`,
            [id, MIDTERM_SOURCE],
        );
        if (!m) return fail(res, 404, "Không tìm thấy ma trận giữa kỳ.");
        if (Number(m.examCount)) {
            // Còn đề đã duyệt dùng ma trận này: chỉ ẩn khỏi danh sách
            await db.query("UPDATE ma_tran_de SET trang_thai = 'DA_LUU_TRU' WHERE ma_ma_tran = ?", [id]);
        } else {
            await db.query("DELETE FROM ma_tran_de WHERE ma_ma_tran = ?", [id]);
        }
        res.json({ success: true, message: `Đã xoá ma trận giữa kỳ "${m.name}".` });
    } catch (err) {
        console.error("DELETE /api/sinhde/midterm/:id:", err);
        fail(res, 500, "Không xoá được ma trận giữa kỳ.");
    }
});

module.exports = router;
