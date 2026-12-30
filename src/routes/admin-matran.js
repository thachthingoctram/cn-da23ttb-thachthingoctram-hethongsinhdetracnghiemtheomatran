/* routes/admin-matran.js — Quản trị viên import và quản lý ma trận đề
   Gắn ở server.js: app.use("/api/admin/matran", requireApi(ADMIN), adminMatranRoutes)

       GET    /                     tất cả ma trận (kể cả bản nháp)
       GET    /options/courses      học phần đang hoạt động + giảng viên phụ trách
       GET    /template?courseId=   file mẫu Word (.docx, điền sẵn Môn học và các CĐR của học phần)
       POST   /import/preview       multipart: file (.docx / .doc), courseId -> kết quả kiểm tra, chưa lưu
       POST   /import/commit        multipart: file, courseId, status -> lưu ma trận
       GET    /:id/detail           chi tiết ma trận
       GET    /:id/export           tải file ma trận
       PATCH  /:id/status           { status: NHAP | DANG_SU_DUNG | DA_LUU_TRU }
       DELETE /:id                  xoá ma trận chưa có đề

   Khi import: chương / CĐR / liên kết chương – CĐR chưa có trong học phần được tạo mới
   (nên file phải có Tên chương / Nội dung CĐR cho mã mới). Thiếu câu trong ngân hàng chỉ là
   cảnh báo: giảng viên import câu hỏi sau, trang Sinh đề sẽ kiểm tra đủ câu từng ô trước khi sinh.
*/
const express = require("express");
const multer = require("multer");
const router = express.Router();
const db = require("../db");
const matrixFile = require("../lib/matrix-file");
const wordMatrix = require("../lib/word-matrix");
const outcomeCode = require("../lib/outcome-code");
const { helpers } = require("./matrande");

const { LEVELS, fetchBlueprints, buildDetail, countExams, sendExport } = helpers;
const LEVEL_LABEL = { DE: "Dễ", TRUNG_BINH: "TB", KHO: "Khó" };
const STATUSES = ["NHAP", "DANG_SU_DUNG", "DA_LUU_TRU"];
const IMPORT_STATUSES = ["NHAP", "DANG_SU_DUNG"];
// Chương tạm cho CĐR chưa thuộc chương nào khi import ma trận (mã <MÃ HP>_CHUNG)
const PENDING_CHAPTER_NAME = "Chưa phân chương";
// Dấu phiên bản: thấy dòng này trong log khi khởi động server là đang chạy đúng bản mới
const MATRIX_IMPORT_VERSION = "2026-12-15b · ma trận theo CĐR (BM04), import chỉ kiểm tra mẫu";
console.log(`[ma-tran] Import ma trận Word: ${MATRIX_IMPORT_VERSION}`);
// Ma trận import theo mẫu Word BM04 của khoa
const ALLOWED_EXT = ["docx", "doc"];

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 2 * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
        const ext = String(file.originalname || "").toLowerCase().split(".").pop();
        if (!ALLOWED_EXT.includes(ext))
            return cb(new Error("Chỉ nhận file Word (.docx hoặc .doc) theo mẫu ma trận đề thi."));
        cb(null, true);
    },
});

const isPosInt = (v) => Number.isInteger(v) && v > 0;
const up = (v) => String(v ?? "").trim().toUpperCase();

function fail(res, status, message, errors) {
    return res.status(status).json({ success: false, message, errors: errors || [] });
}

async function loadCourse(conn, courseId) {
    const [rows] = await conn.query(
        `SELECT hp.ma_hoc_phan AS id, hp.ma_hoc_phan_code AS code, hp.ten_hoc_phan AS name,
                hp.trang_thai AS status
           FROM hoc_phan hp
          WHERE hp.ma_hoc_phan = ?`,
        [courseId],
    );
    return rows[0] || null;
}

/* Danh mục chương, CĐR, liên kết và số câu HOAT_DONG theo liên kết × mức độ của học phần */
async function loadCatalog(conn, courseId, questionType) {
    const [chapters] = await conn.query(
        `SELECT ma_chuong AS id, ma_chuong_code AS code, ten_chuong AS name, trang_thai AS status
           FROM chuong_kien_thuc WHERE ma_hoc_phan = ?
          ORDER BY thu_tu_hien_thi, ma_chuong`,
        [courseId],
    );
    const [outcomes] = await conn.query(
        `SELECT ma_chuan_dau_ra AS id, ma_chuan_code AS code, noi_dung_chuan_dau_ra AS content, trang_thai AS status
           FROM chuan_dau_ra WHERE ma_hoc_phan = ?`,
        [courseId],
    );
    const [links] = await conn.query(
        `SELECT ma_lien_ket AS id, ma_chuong AS chapterId, ma_chuan_dau_ra AS outcomeId
           FROM chuong_chuan_dau_ra WHERE ma_hoc_phan = ?`,
        [courseId],
    );
    const [counts] = await conn.query(
        `SELECT ma_lien_ket_chuong_cdr AS linkId, muc_do_kho AS level, COUNT(*) AS n
           FROM cau_hoi
          WHERE ma_hoc_phan = ? AND trang_thai = 'HOAT_DONG' AND dang_cau_hoi = ?
          GROUP BY ma_lien_ket_chuong_cdr, muc_do_kho`,
        [courseId, questionType],
    );
    const available = new Map();
    counts.forEach((c) => available.set(`${c.linkId}|${c.level}`, Number(c.n)));
    // Ma trận tính theo CĐR (mẫu BM04): số câu khả dụng = tổng mọi chương của CĐR
    const outcomeOfLink = new Map(links.map((l) => [String(l.id), String(l.outcomeId)]));
    const availableByOutcome = new Map();
    counts.forEach((c) => {
        const k = `${outcomeOfLink.get(String(c.linkId))}|${c.level}`;
        availableByOutcome.set(k, (availableByOutcome.get(k) || 0) + Number(c.n));
    });
    const chapterById = new Map(chapters.map((c) => [String(c.id), c]));
    return {
        chapters: new Map(chapters.map((c) => [up(c.code), c])),
        outcomes: new Map(outcomes.map((o) => [up(o.code), o])),
        links: new Map(links.map((l) => [`${l.chapterId}|${l.outcomeId}`, l.id])),
        chaptersOfOutcome: links.reduce((m, l) => {
            const ch = chapterById.get(String(l.chapterId));
            if (!ch || ch.status !== "HOAT_DONG") return m;
            const key = String(l.outcomeId);
            if (!m.has(key)) m.set(key, []);
            m.get(key).push(ch);
            return m;
        }, new Map()),
        available,
        availableByOutcome,
    };
}

/* Đọc file + đối chiếu danh mục. Không ghi CSDL. */
async function analyze(conn, course, file) {
    const parsed = matrixFile.parseMatrixFile(file.buffer, file.originalname);
    const errors = [...parsed.errors];
    const warnings = [];
    const info = { ...parsed.info };

    if (course.status !== "HOAT_DONG")
        errors.push({ row: null, column: null, message: "Học phần đã ngừng hoạt động, không import được ma trận." });
    if (info.courseCode && up(info.courseCode) !== up(course.code))
        errors.push({
            row: null,
            column: "Mã học phần",
            message: `File ghi mã học phần "${info.courseCode}" nhưng học phần đang chọn là "${course.code}".`,
        });
    if (info.courseName && !info.courseCode) {
        const n = matrixFile.norm;
        const fileName = n(info.courseName);
        if (!fileName.includes(n(course.name)) && !fileName.includes(n(course.code)))
            warnings.push({
                row: null,
                column: "Môn học",
                message: `File ghi Môn học "${info.courseName}" nhưng học phần đang chọn là ${course.code} – ${course.name}. Hãy kiểm tra đúng học phần trước khi lưu.`,
            });
    }
    if (!info.name)
        info.name = `Ma trận ${course.code}${info.totalQuestions ? ` – ${info.totalQuestions} câu` : ""}${
            info.durationMinutes ? ` – ${info.durationMinutes} phút` : ""
        }`;

    const cat = await loadCatalog(conn, course.id, info.questionType);
    const newChapters = new Map(); // CODE -> { code, name, firstRow }
    const newOutcomes = new Map();
    const rows = [];
    const pairSeen = new Map();

    for (const r of parsed.rows) {
        const row = {
            rowNo: r.rowNo,
            chapterCode: r.chapterCode,
            chapterName: r.chapterName,
            outcomeCode: r.outcomeCode,
            outcomeContent: r.outcomeContent,
            counts: r.counts,
            total: r.rowTotal,
            newChapter: false,
            newOutcome: false,
            newLink: false,
            available: { DE: 0, TRUNG_BINH: 0, KHO: 0 },
            valid: r.valid,
        };
        rows.push(row);
        if (!r.valid) continue;
        const err = (column, message) => {
            row.valid = false;
            errors.push({ row: r.rowNo, column, message });
        };
        const warn = (column, message) => warnings.push({ row: r.rowNo, column, message });

        // CĐR
        const outcome = cat.outcomes.get(up(r.outcomeCode));
        if (outcome) {
            row.outcomeCode = outcome.code;
            if (outcome.status !== "HOAT_DONG")
                err("Mã CĐR", `CĐR ${outcome.code} đang ngừng hoạt động trong học phần.`);
            // CĐR đã có: giữ nội dung đang lưu (không cảnh báo)
            row.outcomeContent = outcome.content;
        } else {
            const planned = newOutcomes.get(up(r.outcomeCode));
            if (planned) {
                if (r.outcomeContent && r.outcomeContent !== planned.content)
                    warn("Nội dung CĐR", `CĐR ${r.outcomeCode} có nội dung khác dòng ${planned.firstRow}; dùng nội dung của dòng ${planned.firstRow}.`);
                row.outcomeContent = planned.content;
            } else if (!outcomeCode.isOutcomeCode(r.outcomeCode)) {
                err("Mã CĐR", `CĐR "${r.outcomeCode}" chưa có trong học phần. ${outcomeCode.RULE}`);
            } else if (!r.outcomeContent) {
                err("Nội dung CĐR", `CĐR ${r.outcomeCode} chưa có trong học phần nên cần Nội dung CĐR để tạo mới.`);
            } else {
                newOutcomes.set(up(r.outcomeCode), { code: up(r.outcomeCode), content: r.outcomeContent, firstRow: r.rowNo });
            }
            row.newOutcome = true;
        }

        // Chương
        if (r.chapterCode) {
            const chapter = cat.chapters.get(up(r.chapterCode));
            if (chapter) {
                row.chapterCode = chapter.code;
                if (chapter.status !== "HOAT_DONG")
                    err("Mã chương", `Chương ${chapter.code} đang ngừng hoạt động trong học phần.`);
                // Chương đã có: giữ tên đang lưu (không cảnh báo)
                row.chapterName = chapter.name;
            } else {
                const planned = newChapters.get(up(r.chapterCode));
                if (planned) {
                    if (r.chapterName && r.chapterName !== planned.name)
                        warn("Tên chương", `Chương ${r.chapterCode} có tên khác dòng ${planned.firstRow}; dùng tên của dòng ${planned.firstRow}.`);
                    row.chapterName = planned.name;
                } else if (!r.chapterName) {
                    err("Tên chương", `Chương ${r.chapterCode} chưa có trong học phần nên cần Tên chương để tạo mới.`);
                } else {
                    newChapters.set(up(r.chapterCode), { code: r.chapterCode, name: r.chapterName, firstRow: r.rowNo });
                }
                row.newChapter = true;
            }
        } else {
            // Mẫu Word của khoa chỉ có CĐR: ô ma trận tính theo CĐR (lấy câu ở MỌI chương của CĐR).
            // Ô được lưu vào liên kết của chương đầu tiên; CĐR chưa có chương (hoặc CĐR mới) thì
            // gắn tạm vào chương "Chưa phân chương" của học phần.
            const list = outcome ? cat.chaptersOfOutcome.get(String(outcome.id)) || [] : [];
            if (list.length) {
                row.chapterCode = list[0].code;
                row.chapterName = list.map((c) => c.name).join(", ");
                row.chapterCodes = list.map((c) => c.code);
            } else {
                const code = `${course.code}_CHUNG`.slice(0, 50);
                const existing = cat.chapters.get(up(code));
                row.chapterCode = existing ? existing.code : code;
                row.chapterName = existing ? existing.name : PENDING_CHAPTER_NAME;
                row.pendingChapter = true;
                if (!existing && !newChapters.has(up(code)))
                    newChapters.set(up(code), { code, name: PENDING_CHAPTER_NAME, firstRow: r.rowNo });
            }
        }
        if (!row.valid) continue;

        // Ma trận tính theo CĐR: mỗi CĐR chỉ một dòng
        const pair = up(row.outcomeCode);
        if (pairSeen.has(pair)) {
            err("Mã CĐR", `CĐR ${row.outcomeCode} bị lặp với dòng ${pairSeen.get(pair)} (ma trận tính theo CĐR, mỗi CĐR một dòng).`);
            continue;
        }
        pairSeen.set(pair, r.rowNo);

        // Liên kết chương × CĐR lưu ô ma trận.
        // Import chỉ kiểm tra file đúng mẫu; KHÔNG kiểm tra ngân hàng đủ câu —
        // việc đó trang Sinh đề làm khi giảng viên chọn ma trận để sinh.
        const ch = cat.chapters.get(up(row.chapterCode));
        const oc = cat.outcomes.get(up(row.outcomeCode));
        const linkId = ch && oc ? cat.links.get(`${ch.id}|${oc.id}`) : null;
        row.newLink = !linkId;
    }

    const levelSums = parsed.levelSums || { DE: 0, TRUNG_BINH: 0, KHO: 0 };
    return {
        course,
        info,
        rows,
        errors,
        warnings,
        summary: {
            rows: rows.length,
            sum: parsed.sum || 0,
            levelSums,
            newChapters: newChapters.size,
            newOutcomes: newOutcomes.size,
            newLinks: rows.filter((r) => r.valid && r.newLink).length,
        },
        plan: { newChapters, newOutcomes },
    };
}

/* multer bọc trong promise để báo lỗi tải file bằng JSON */
function receiveFile(req, res) {
    return new Promise((resolve) => {
        upload.single("file")(req, res, (err) => {
            if (err) {
                fail(res, 400, err.code === "LIMIT_FILE_SIZE" ? "File vượt quá 2 MB." : err.message);
                return resolve(null);
            }
            if (!req.file) {
                fail(res, 400, "Chưa chọn file ma trận.");
                return resolve(null);
            }
            resolve(req.file);
        });
    });
}

const publicResult = (a) => ({
    course: a.course,
    info: a.info,
    rows: a.rows,
    errors: a.errors,
    warnings: a.warnings,
    summary: a.summary,
});

/* ---------------- Danh mục ---------------- */
router.get("/options/courses", async (req, res) => {
    try {
        const [rows] = await db.query(
            `SELECT hp.ma_hoc_phan AS id, hp.ma_hoc_phan_code AS code, hp.ten_hoc_phan AS name,
                    (SELECT COUNT(*) FROM phan_cong_giang_day pc WHERE pc.ma_hoc_phan = hp.ma_hoc_phan) AS lecturerCount
               FROM hoc_phan hp
              WHERE hp.trang_thai = 'HOAT_DONG'
              ORDER BY hp.ma_hoc_phan_code`,
        );
        res.json({ success: true, courses: rows });
    } catch (err) {
        console.error("GET /api/admin/matran/options/courses:", err);
        fail(res, 500, "Không tải được danh sách học phần.");
    }
});

// Kiểm tra phiên bản đang chạy: mở /api/admin/matran/version
router.get("/version", (req, res) => res.json({ success: true, version: MATRIX_IMPORT_VERSION }));

router.get("/template", async (req, res) => {
    try {
        const courseId = Number(req.query.courseId);
        let course = null;
        let rows = [];
        if (isPosInt(courseId)) {
            course = await loadCourse(db, courseId);
            if (course) {
                // Mẫu của khoa chỉ có cột Mã CĐR: mỗi CĐR đang hoạt động một dòng
                [rows] = await db.query(
                    `SELECT ma_chuan_code AS outcomeCode, noi_dung_chuan_dau_ra AS outcomeContent
                       FROM chuan_dau_ra
                      WHERE ma_hoc_phan = ? AND trang_thai = 'HOAT_DONG'
                      ORDER BY thu_tu_hien_thi, ma_chuan_dau_ra`,
                    [courseId],
                );
            }
        }
        const buffer = wordMatrix.buildWordTemplate({ course, rows });
        const name = `File_mau${course ? `_${course.code}` : ""}.docx`.replace(/[^\w.-]+/g, "_");
        res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
        res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
        res.send(buffer);
    } catch (err) {
        console.error("GET /api/admin/matran/template:", err);
        fail(res, 500, "Không tạo được file mẫu.");
    }
});

/* ---------------- Import ---------------- */
router.post("/import/preview", async (req, res) => {
    const file = await receiveFile(req, res);
    if (!file) return;
    const courseId = Number(req.body?.courseId);
    if (!isPosInt(courseId)) return fail(res, 400, "Chưa chọn học phần.");
    try {
        const course = await loadCourse(db, courseId);
        if (!course) return fail(res, 404, "Không tìm thấy học phần.");
        const result = await analyze(db, course, file);
        res.json({ success: true, ...publicResult(result) });
    } catch (err) {
        console.error("POST /api/admin/matran/import/preview:", err);
        fail(res, 500, "Không kiểm tra được file ma trận.");
    }
});

router.post("/import/commit", async (req, res) => {
    const file = await receiveFile(req, res);
    if (!file) return;
    const courseId = Number(req.body?.courseId);
    const status = req.body?.status || "NHAP";
    if (!isPosInt(courseId)) return fail(res, 400, "Chưa chọn học phần.");
    if (!IMPORT_STATUSES.includes(status)) return fail(res, 400, "Trạng thái ma trận không hợp lệ.");
    const userId = Number(req.session?.user?.ma_nguoi_dung);

    const conn = await db.getConnection();
    try {
        await conn.beginTransaction();
        // Khoá học phần để hai lần import cùng lúc không tạo trùng chương / CĐR
        const [locked] = await conn.query(
            "SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan = ? FOR UPDATE",
            [courseId],
        );
        if (!locked.length) {
            await conn.rollback();
            return fail(res, 404, "Không tìm thấy học phần.");
        }
        const course = await loadCourse(conn, courseId);
        const result = await analyze(conn, course, file);
        if (result.errors.length) {
            await conn.rollback();
            return res.status(400).json({
                success: false,
                message: `File còn ${result.errors.length} lỗi nên chưa lưu. Hãy sửa file rồi import lại.`,
                ...publicResult(result),
            });
        }

        // 1. Chương và CĐR mới (thêm vào cuối danh sách)
        const nextOrder = async (table) => {
            const [[r]] = await conn.query(
                `SELECT COALESCE(MAX(thu_tu_hien_thi), 0) AS m FROM ${table} WHERE ma_hoc_phan = ?`,
                [courseId],
            );
            return Number(r.m) + 1;
        };
        let order = await nextOrder("chuong_kien_thuc");
        for (const ch of result.plan.newChapters.values()) {
            await conn.query(
                `INSERT INTO chuong_kien_thuc (ma_hoc_phan, ma_chuong_code, ten_chuong, thu_tu_hien_thi)
                 VALUES (?, ?, ?, ?)`,
                [courseId, ch.code, ch.name, order++],
            );
        }
        order = await nextOrder("chuan_dau_ra");
        for (const oc of result.plan.newOutcomes.values()) {
            await conn.query(
                `INSERT INTO chuan_dau_ra (ma_hoc_phan, ma_chuan_code, noi_dung_chuan_dau_ra, thu_tu_hien_thi)
                 VALUES (?, ?, ?, ?)`,
                [courseId, oc.code, oc.content, order++],
            );
        }

        // 2. Liên kết chương – CĐR
        const cat = await loadCatalog(conn, courseId, result.info.questionType);
        const cells = [];
        for (const row of result.rows) {
            const ch = cat.chapters.get(up(row.chapterCode));
            const oc = cat.outcomes.get(up(row.outcomeCode));
            let linkId = cat.links.get(`${ch.id}|${oc.id}`);
            if (!linkId) {
                const [r] = await conn.query(
                    `INSERT INTO chuong_chuan_dau_ra (ma_hoc_phan, ma_chuong, ma_chuan_dau_ra, ghi_chu)
                     VALUES (?, ?, ?, ?)`,
                    [courseId, ch.id, oc.id, "Tạo khi import ma trận đề"],
                );
                linkId = r.insertId;
                cat.links.set(`${ch.id}|${oc.id}`, linkId);
            }
            LEVELS.forEach((l) => {
                if (row.counts[l] > 0) cells.push([linkId, l, row.counts[l]]);
            });
        }

        // 3. Ma trận và các ô
        const [mx] = await conn.query(
            `INSERT INTO ma_tran_de
                (ma_hoc_phan, ten_ma_tran, thoi_gian_lam_bai_phut, tong_so_cau_muc_tieu, nganh_ma_lop, trang_thai, nguoi_tao)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                courseId,
                result.info.name,
                result.info.durationMinutes,
                result.info.totalQuestions,
                result.info.classCode || null,
                status,
                userId,
            ],
        );
        const matrixId = mx.insertId;
        await conn.query(
            `INSERT INTO chi_tiet_ma_tran
                (ma_ma_tran, ma_hoc_phan, ma_lien_ket_chuong_cdr, dang_cau_hoi, muc_do_kho, so_cau_yeu_cau, thu_tu_hien_thi)
             VALUES ?`,
            [cells.map((c, i) => [matrixId, courseId, c[0], result.info.questionType, c[1], c[2], i + 1])],
        );

        // 4. Kiểm tra lại tổng trước khi chốt
        const [[check]] = await conn.query(
            "SELECT COALESCE(SUM(so_cau_yeu_cau), 0) AS s FROM chi_tiet_ma_tran WHERE ma_ma_tran = ?",
            [matrixId],
        );
        if (Number(check.s) !== Number(result.info.totalQuestions))
            throw new Error(`Tổng ô (${check.s}) khác tổng số câu (${result.info.totalQuestions}).`);

        await conn.commit();
        const [matrix] = await fetchBlueprints(db, matrixId);
        res.status(201).json({
            success: true,
            message:
                status === "DANG_SU_DUNG"
                    ? `Đã import và áp dụng ma trận "${result.info.name}" cho học phần ${course.code}.`
                    : `Đã import ma trận "${result.info.name}" ở dạng bản nháp.`,
            matrix,
            summary: result.summary,
            warnings: result.warnings,
        });
    } catch (err) {
        await conn.rollback().catch(() => {});
        console.error("POST /api/admin/matran/import/commit:", err);
        fail(res, 500, "Không lưu được ma trận.");
    } finally {
        conn.release();
    }
});

/* ---------------- Danh sách / chi tiết ---------------- */
router.get("/", async (req, res) => {
    try {
        // Chỉ ma trận do quản trị viên import (ma trận tự lập cũ, nếu còn, không hiện)
        res.json({ success: true, matrices: await fetchBlueprints(db, null, null, { hideAuto: true }) });
    } catch (err) {
        console.error("GET /api/admin/matran:", err);
        fail(res, 500, "Không tải được danh sách ma trận.");
    }
});

router.get("/:id/detail", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    try {
        const detail = await buildDetail(db, id);
        if (!detail) return fail(res, 404, "Không tìm thấy ma trận.");
        res.json({ success: true, ...detail });
    } catch (err) {
        console.error("GET /api/admin/matran/:id/detail:", err);
        fail(res, 500, "Không tải được chi tiết ma trận.");
    }
});

router.get("/:id/export", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    try {
        const [bp] = await fetchBlueprints(db, id);
        if (!bp) return fail(res, 404, "Không tìm thấy ma trận.");
        await sendExport(res, db, bp);
    } catch (err) {
        console.error("GET /api/admin/matran/:id/export:", err);
        fail(res, 500, "Không xuất được file ma trận.");
    }
});

router.patch("/:id/status", async (req, res) => {
    const id = Number(req.params.id);
    const status = req.body?.status;
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    if (!STATUSES.includes(status)) return fail(res, 400, "Trạng thái không hợp lệ.");
    try {
        const [bp] = await fetchBlueprints(db, id);
        if (!bp) return fail(res, 404, "Không tìm thấy ma trận.");
        if (status === "NHAP" && bp.examCount > 0)
            return fail(res, 409, "Ma trận đã có đề thi nên không đưa về bản nháp được. Hãy chuyển sang Lưu trữ.");
        if (status === "DANG_SU_DUNG") {
            const sum = bp.cells.reduce((s, c) => s + Number(c.requiredCount), 0);
            if (sum !== Number(bp.totalQuestions))
                return fail(res, 409, `Tổng số câu trong các ô (${sum}) khác tổng số câu của đề (${bp.totalQuestions}).`);
        }
        await db.query("UPDATE ma_tran_de SET trang_thai = ? WHERE ma_ma_tran = ?", [status, id]);
        const label = { NHAP: "bản nháp", DANG_SU_DUNG: "đang áp dụng", DA_LUU_TRU: "lưu trữ" }[status];
        res.json({ success: true, message: `Đã chuyển ma trận sang ${label}.` });
    } catch (err) {
        console.error("PATCH /api/admin/matran/:id/status:", err);
        fail(res, 500, "Không đổi được trạng thái ma trận.");
    }
});

router.delete("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!isPosInt(id)) return fail(res, 400, "Mã ma trận không hợp lệ.");
    try {
        if ((await countExams(db, id)) > 0)
            return fail(res, 409, "Ma trận đã có đề thi nên không xoá được. Hãy chuyển sang Lưu trữ.");
        const [r] = await db.query("DELETE FROM ma_tran_de WHERE ma_ma_tran = ?", [id]);
        if (!r.affectedRows) return fail(res, 404, "Không tìm thấy ma trận.");
        res.json({ success: true, message: "Đã xoá ma trận." });
    } catch (err) {
        console.error("DELETE /api/admin/matran/:id:", err);
        fail(res, 500, "Không xoá được ma trận.");
    }
});

module.exports = router;
// Dùng cho kiểm thử tự động (tests/matrix-import.test.js)
module.exports._test = { analyze };
