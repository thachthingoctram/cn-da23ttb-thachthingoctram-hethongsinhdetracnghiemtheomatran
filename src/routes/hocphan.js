const express = require("express");
const router = express.Router();
const db = require("../db");
const scope = require("../middleware/scope");
const STATUSES = ["HOAT_DONG", "NGUNG_HOAT_DONG"];

// Mọi thao tác trên học phần / chương / CĐR / liên kết phải thuộc học phần của giảng viên đang đăng nhập
router.use(
    scope.guard((req) => [
        ["course", scope.idAfter(req)],
        ["chapter", scope.idAfter(req, "chuong")],
        ["outcome", scope.idAfter(req, "chuan-dau-ra")],
        ["link", scope.idAfter(req, "lien-ket")],
        ["course", req.query?.ma_hoc_phan],
        ["course", req.body?.ma_hoc_phan],
        ["chapter", req.query?.ma_chuong],
        ["chapter", req.body?.ma_chuong],
        ["chapter", req.body?.ma_chuong_cha],
        ["outcome", req.body?.ma_chuan_dau_ra],
    ]),
);

router.get("/", async (req, res) => {
    try {
        const { keyword = "", ma_don_vi = "", trang_thai = "" } = req.query;
        const conditions = [scope.COURSE_FILTER("hp.ma_hoc_phan")];
        const params = [scope.uid(req)];
        if (keyword.trim()) {
            conditions.push(
                "(hp.ma_hoc_phan_code LIKE ? OR hp.ten_hoc_phan LIKE ? OR dv.ten_don_vi LIKE ?)",
            );
            params.push(
                `%${keyword.trim()}%`,
                `%${keyword.trim()}%`,
                `%${keyword.trim()}%`,
            );
        }
        if (ma_don_vi && Number.isInteger(Number(ma_don_vi))) {
            conditions.push("hp.ma_don_vi = ?");
            params.push(Number(ma_don_vi));
        }
        if (trang_thai && STATUSES.includes(trang_thai)) {
            conditions.push("hp.trang_thai = ?");
            params.push(trang_thai);
        }
        const where = conditions.length
            ? `WHERE ${conditions.join(" AND ")}`
            : "";
        const [rows] = await db.query(
            `
            SELECT hp.ma_hoc_phan, hp.ma_don_vi, hp.ma_hoc_phan_code,
                   hp.ten_hoc_phan, hp.mo_ta, hp.trang_thai, hp.ngay_tao,
                   dv.ten_don_vi, dv.loai_don_vi,
                   COUNT(DISTINCT q.ma_cau_hoi) AS so_cau_hoi
            FROM hoc_phan hp
            LEFT JOIN don_vi dv ON dv.ma_don_vi = hp.ma_don_vi
            LEFT JOIN cau_hoi q ON q.ma_hoc_phan = hp.ma_hoc_phan
            ${where}
            GROUP BY hp.ma_hoc_phan, hp.ma_don_vi, hp.ma_hoc_phan_code,
                     hp.ten_hoc_phan, hp.mo_ta, hp.trang_thai, hp.ngay_tao,
                     dv.ten_don_vi, dv.loai_don_vi
            ORDER BY hp.ngay_tao DESC, hp.ten_hoc_phan`,
            params,
        );
        res.json({ success: true, courses: rows });
    } catch (error) {
        console.error("GET /api/hocphan:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải danh sách học phần.",
        });
    }
});

/* Chi tiết một học phần (bấm vào thẻ học phần): thông tin chung, câu hỏi theo mức độ / dạng,
   chương (kèm CĐR), CĐR (kèm chương), ma trận đang áp dụng và số đề đã duyệt.
   Quyền: router.use(scope.guard) ở trên đã chặn học phần không thuộc giảng viên. */
router.get("/:id/chi-tiet", async (req, res) => {
    const id = Number(req.params.id);
    if (!isValidId(id)) return res.status(400).json({ success: false, message: "Mã học phần không hợp lệ." });
    try {
        const [[course]] = await db.query(
            `SELECT hp.ma_hoc_phan, hp.ma_hoc_phan_code, hp.ten_hoc_phan, hp.mo_ta, hp.trang_thai, hp.ngay_tao,
                    dv.ten_don_vi
               FROM hoc_phan hp
               LEFT JOIN don_vi dv ON dv.ma_don_vi = hp.ma_don_vi
              WHERE hp.ma_hoc_phan = ? AND ${scope.COURSE_FILTER("hp.ma_hoc_phan")}`,
            [id, scope.uid(req)],
        );
        if (!course) return res.status(404).json({ success: false, message: "Không tìm thấy học phần." });

        const [questionRows] = await db.query(
            `SELECT dang_cau_hoi AS type, muc_do_kho AS level, trang_thai AS status, COUNT(*) AS n
               FROM cau_hoi WHERE ma_hoc_phan = ? GROUP BY dang_cau_hoi, muc_do_kho, trang_thai`,
            [id],
        );
        const questions = { total: 0, active: 0, byLevel: { DE: 0, TRUNG_BINH: 0, KHO: 0 }, byType: {} };
        questionRows.forEach((r) => {
            const n = Number(r.n);
            questions.total += n;
            if (r.status !== "HOAT_DONG") return;
            questions.active += n;
            questions.byLevel[r.level] = (questions.byLevel[r.level] || 0) + n;
            questions.byType[r.type] = (questions.byType[r.type] || 0) + n;
        });

        const [chapters] = await db.query(
            `SELECT ma_chuong AS id, ma_chuong_code AS code, ten_chuong AS name, trang_thai AS status
               FROM chuong_kien_thuc WHERE ma_hoc_phan = ? ORDER BY thu_tu_hien_thi, ma_chuong`,
            [id],
        );
        const [outcomes] = await db.query(
            `SELECT ma_chuan_dau_ra AS id, ma_chuan_code AS code, noi_dung_chuan_dau_ra AS content, trang_thai AS status
               FROM chuan_dau_ra WHERE ma_hoc_phan = ? ORDER BY thu_tu_hien_thi, ma_chuan_dau_ra`,
            [id],
        );
        const [links] = await db.query(
            `SELECT lk.ma_chuong AS chapterId, lk.ma_chuan_dau_ra AS outcomeId,
                    COUNT(q.ma_cau_hoi) AS questionCount,
                    SUM(q.muc_do_kho = 'DE') AS DE,
                    SUM(q.muc_do_kho = 'TRUNG_BINH') AS TRUNG_BINH,
                    SUM(q.muc_do_kho = 'KHO') AS KHO
               FROM chuong_chuan_dau_ra lk
               LEFT JOIN cau_hoi q ON q.ma_lien_ket_chuong_cdr = lk.ma_lien_ket AND q.trang_thai = 'HOAT_DONG'
              WHERE lk.ma_hoc_phan = ?
              GROUP BY lk.ma_lien_ket, lk.ma_chuong, lk.ma_chuan_dau_ra`,
            [id],
        );
        const chapterById = new Map(chapters.map((c) => [String(c.id), c]));
        const outcomeById = new Map(outcomes.map((o) => [String(o.id), o]));
        const zero = () => ({ DE: 0, TRUNG_BINH: 0, KHO: 0 });
        chapters.forEach((c) => Object.assign(c, { outcomes: [], questionCount: 0, byLevel: zero() }));
        outcomes.forEach((o) => Object.assign(o, { chapters: [], questionCount: 0, byLevel: zero() }));
        links.forEach((l) => {
            const c = chapterById.get(String(l.chapterId));
            const o = outcomeById.get(String(l.outcomeId));
            const n = Number(l.questionCount);
            if (c && o) {
                c.outcomes.push(o.code);
                o.chapters.push(c.code);
            }
            [c, o].forEach((x) => {
                if (!x) return;
                x.questionCount += n;
                ["DE", "TRUNG_BINH", "KHO"].forEach((lv) => (x.byLevel[lv] += Number(l[lv] || 0)));
            });
        });

        const [matrices] = await db.query(
            `SELECT mt.ma_ma_tran AS id, mt.ten_ma_tran AS name, mt.tong_so_cau_muc_tieu AS totalQuestions,
                    mt.thoi_gian_lam_bai_phut AS durationMinutes, mt.trang_thai AS status,
                    (SELECT COUNT(*) FROM de_thi d WHERE d.ma_ma_tran = mt.ma_ma_tran) AS examCount
               FROM ma_tran_de mt
              WHERE mt.ma_hoc_phan = ? AND mt.nguon <> 'TU_DONG' AND mt.trang_thai = 'DANG_SU_DUNG'
                AND (mt.nguon <> 'GIANG_VIEN' OR mt.nguoi_tao = ?)
              ORDER BY mt.ma_ma_tran DESC`,
            [id, scope.uid(req)],
        );
        const [[examStats]] = await db.query(
            "SELECT COUNT(*) AS n FROM de_thi WHERE ma_hoc_phan = ? AND nguoi_tao = ?",
            [id, scope.uid(req)],
        );
        const [recentExams] = await db.query(
            `SELECT d.ma_de_thi AS id, d.ten_de_thi AS name, d.ma_phien_ban AS versionCode,
                    d.thoi_diem_duyet AS approvedAt, mt.ten_ma_tran AS matrixName,
                    (SELECT COUNT(*) FROM cau_hoi_trong_de ct WHERE ct.ma_de_thi = d.ma_de_thi) AS questionCount
               FROM de_thi d JOIN ma_tran_de mt ON mt.ma_ma_tran = d.ma_ma_tran
              WHERE d.ma_hoc_phan = ?
              ORDER BY d.ma_de_thi DESC LIMIT 10`,
            [id],
        );

        res.json({
            success: true,
            course,
            questions,
            chapters: chapters.map(({ id: _id, ...c }) => c),
            outcomes: outcomes.map(({ id: _id, ...o }) => o),
            matrices: matrices.map((m) => ({ ...m, examCount: Number(m.examCount) })),
            examCount: Number(examStats.n),
            recentExams: recentExams.map((e) => ({ ...e, questionCount: Number(e.questionCount) })),
        });
    } catch (error) {
        console.error("GET /api/hocphan/:id/chi-tiet:", error);
        res.status(500).json({ success: false, message: "Không tải được chi tiết học phần." });
    }
});

router.get("/options/units", async (req, res) => {
    try {
        const [rows] = await db.query(`
            SELECT dv.ma_don_vi, dv.ten_don_vi, dv.loai_don_vi, cha.ten_don_vi AS ten_khoa
            FROM don_vi dv LEFT JOIN don_vi cha ON cha.ma_don_vi = dv.ma_don_vi_cap_tren
            WHERE dv.trang_thai = 'HOAT_DONG'
            ORDER BY FIELD(dv.loai_don_vi, 'KHOA', 'BO_MON'), dv.ten_don_vi`);
        // Đơn vị của giảng viên (do quản trị viên gán khi cấp tài khoản) để chọn sẵn khi thêm học phần
        const myUnit = req.session?.user?.ma_don_vi ?? null;
        res.json({
            success: true,
            units: rows,
            my_unit: rows.some((r) => Number(r.ma_don_vi) === Number(myUnit))
                ? Number(myUnit)
                : null,
        });
    } catch (error) {
        console.error("GET /api/hocphan/options/units:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải danh sách đơn vị.",
        });
    }
});

router.get("/stats", async (req, res) => {
    try {
        const [[stats]] = await db.query(
            `SELECT COUNT(*) AS tong_so,
                    COALESCE(SUM(trang_thai = 'HOAT_DONG'), 0) AS dang_hoat_dong,
                    COALESCE(SUM(trang_thai = 'NGUNG_HOAT_DONG'), 0) AS ngung_hoat_dong
               FROM hoc_phan
              WHERE ${scope.COURSE_FILTER("ma_hoc_phan")}`,
            [scope.uid(req)],
        );
        const [[questions]] = await db.query(
            `SELECT COUNT(*) AS tong_cau_hoi FROM cau_hoi WHERE ${scope.COURSE_FILTER("ma_hoc_phan")}`,
            [scope.uid(req)],
        );
        res.json({
            success: true,
            stats: { ...stats, tong_cau_hoi: questions.tong_cau_hoi },
        });
    } catch (error) {
        console.error("GET /api/hocphan/stats:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải thống kê học phần.",
        });
    }
});

function validate(body) {
    if (!String(body.ma_hoc_phan_code || "").trim())
        return "Vui lòng nhập mã học phần.";
    if (!String(body.ten_hoc_phan || "").trim())
        return "Vui lòng nhập tên học phần.";
    if (String(body.ma_hoc_phan_code).trim().length > 50)
        return "Mã học phần không được vượt quá 50 ký tự.";
    if (!STATUSES.includes(body.trang_thai || "HOAT_DONG"))
        return "Trạng thái học phần không hợp lệ.";
    if (
        body.ma_don_vi &&
        (!Number.isInteger(Number(body.ma_don_vi)) ||
            Number(body.ma_don_vi) <= 0)
    )
        return "Đơn vị quản lý không hợp lệ.";
    return null;
}

async function checkUnit(unitId) {
    if (!unitId) return true;
    const [rows] = await db.query(
        "SELECT ma_don_vi FROM don_vi WHERE ma_don_vi = ? AND trang_thai = 'HOAT_DONG'",
        [Number(unitId)],
    );
    return rows.length > 0;
}

router.post("/", async (req, res) => {
    const errorMessage = validate(req.body);
    if (errorMessage)
        return res.status(400).json({ success: false, message: errorMessage });
    const {
        ma_hoc_phan_code,
        ten_hoc_phan,
        mo_ta = "",
        ma_don_vi = null,
        trang_thai = "HOAT_DONG",
    } = req.body;
    try {
        if (!(await checkUnit(ma_don_vi)))
            return res.status(400).json({
                success: false,
                message:
                    "Đơn vị quản lý không tồn tại hoặc đã ngừng hoạt động.",
            });
        const [result] = await db.query(
            "INSERT INTO hoc_phan (ma_don_vi, nguoi_tao, ma_hoc_phan_code, ten_hoc_phan, mo_ta, trang_thai) VALUES (?, ?, ?, ?, ?, ?)",
            [
                ma_don_vi || null,
                scope.uid(req),
                ma_hoc_phan_code.trim(),
                ten_hoc_phan.trim(),
                mo_ta.trim(),
                trang_thai,
            ],
        );
        res.status(201).json({
            success: true,
            message: "Thêm học phần thành công.",
            id: result.insertId,
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY")
            return res
                .status(409)
                .json({
                    success: false,
                    message: "Bạn đã có học phần dùng mã này.",
                });
        console.error("POST /api/hocphan:", error);
        res.status(500).json({
            success: false,
            message: "Không thể thêm học phần.",
        });
    }
});

router.put("/:id", async (req, res) => {
    const id = Number(req.params.id);
    const errorMessage = validate(req.body);
    if (!Number.isInteger(id) || id <= 0)
        return res
            .status(400)
            .json({ success: false, message: "Mã học phần không hợp lệ." });
    if (errorMessage)
        return res.status(400).json({ success: false, message: errorMessage });
    const {
        ma_hoc_phan_code,
        ten_hoc_phan,
        mo_ta = "",
        ma_don_vi = null,
        trang_thai = "HOAT_DONG",
    } = req.body;
    try {
        if (!(await checkUnit(ma_don_vi)))
            return res.status(400).json({
                success: false,
                message:
                    "Đơn vị quản lý không tồn tại hoặc đã ngừng hoạt động.",
            });
        const [result] = await db.query(
            "UPDATE hoc_phan SET ma_don_vi = ?, ma_hoc_phan_code = ?, ten_hoc_phan = ?, mo_ta = ?, trang_thai = ? WHERE ma_hoc_phan = ?",
            [
                ma_don_vi || null,
                ma_hoc_phan_code.trim(),
                ten_hoc_phan.trim(),
                mo_ta.trim(),
                trang_thai,
                id,
            ],
        );
        if (!result.affectedRows)
            return res
                .status(404)
                .json({ success: false, message: "Không tìm thấy học phần." });
        res.json({ success: true, message: "Cập nhật học phần thành công." });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY")
            return res.status(409).json({
                success: false,
                message: "Bạn đã có học phần khác dùng mã này.",
            });
        console.error("PUT /api/hocphan/:id:", error);
        res.status(500).json({
            success: false,
            message: "Không thể cập nhật học phần.",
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
        const [result] = await db.query(
            "UPDATE hoc_phan SET trang_thai = ? WHERE ma_hoc_phan = ?",
            [trang_thai, id],
        );
        if (!result.affectedRows)
            return res
                .status(404)
                .json({ success: false, message: "Không tìm thấy học phần." });
        res.json({
            success: true,
            message: "Cập nhật trạng thái học phần thành công.",
        });
    } catch (error) {
        console.error("PATCH /api/hocphan/:id/status:", error);
        res.status(500).json({
            success: false,
            message: "Không thể cập nhật trạng thái học phần.",
        });
    }
});

// =========================
// QUẢN LÝ CHƯƠNG KIẾN THỨC
// =========================

function isValidId(value) {
    return Number.isInteger(Number(value)) && Number(value) > 0;
}

async function checkCourse(courseId) {
    const [rows] = await db.query(
        "SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan = ?",
        [Number(courseId)],
    );
    return rows.length > 0;
}

async function checkParentChapter(parentId, courseId) {
    if (!parentId) return true;

    const [rows] = await db.query(
        `SELECT ma_chuong
         FROM chuong_kien_thuc
         WHERE ma_chuong = ? AND ma_hoc_phan = ?`,
        [Number(parentId), Number(courseId)],
    );

    return rows.length > 0;
}

// Lấy danh sách chương theo học phần
router.get("/chuong", async (req, res) => {
    try {
        const { ma_hoc_phan } = req.query;

        if (!isValidId(ma_hoc_phan)) {
            return res.status(400).json({
                success: false,
                message: "Mã học phần không hợp lệ.",
            });
        }

        const [rows] = await db.query(
            `SELECT ma_chuong, ma_hoc_phan, ma_chuong_cha,
                    ma_chuong_code, ten_chuong, mo_ta,
                    thu_tu_hien_thi, trang_thai
             FROM chuong_kien_thuc
             WHERE ma_hoc_phan = ?
             ORDER BY thu_tu_hien_thi, ma_chuong`,
            [Number(ma_hoc_phan)],
        );

        res.json({ success: true, chapters: rows });
    } catch (error) {
        console.error("GET /chuong:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải danh sách chương.",
        });
    }
});

// Thêm chương
router.post("/chuong", async (req, res) => {
    try {
        const {
            ma_hoc_phan,
            ma_chuong_cha = null,
            ma_chuong_code,
            ten_chuong,
            mo_ta = "",
            thu_tu_hien_thi = 1,
            trang_thai = "HOAT_DONG",
        } = req.body;

        if (
            !isValidId(ma_hoc_phan) ||
            !String(ma_chuong_code || "").trim() ||
            !String(ten_chuong || "").trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Vui lòng nhập đầy đủ thông tin chương.",
            });
        }

        if (String(ma_chuong_code).trim().length > 50) {
            return res.status(400).json({
                success: false,
                message: "Mã chương không được vượt quá 50 ký tự.",
            });
        }

        if (!STATUSES.includes(trang_thai)) {
            return res.status(400).json({
                success: false,
                message: "Trạng thái chương không hợp lệ.",
            });
        }

        if (!isValidId(thu_tu_hien_thi)) {
            return res.status(400).json({
                success: false,
                message: "Thứ tự hiển thị phải là số nguyên dương.",
            });
        }

        if (!(await checkCourse(ma_hoc_phan))) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy học phần.",
            });
        }

        if (!(await checkParentChapter(ma_chuong_cha, ma_hoc_phan))) {
            return res.status(400).json({
                success: false,
                message: "Chương cha không thuộc học phần đã chọn.",
            });
        }

        const [result] = await db.query(
            `INSERT INTO chuong_kien_thuc
             (ma_hoc_phan, ma_chuong_cha, ma_chuong_code,
              ten_chuong, mo_ta, thu_tu_hien_thi, trang_thai)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [
                Number(ma_hoc_phan),
                ma_chuong_cha ? Number(ma_chuong_cha) : null,
                ma_chuong_code.trim(),
                ten_chuong.trim(),
                mo_ta.trim(),
                Number(thu_tu_hien_thi),
                trang_thai,
            ],
        );

        res.status(201).json({
            success: true,
            message: "Thêm chương thành công.",
            id: result.insertId,
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Mã chương đã tồn tại trong học phần.",
            });
        }

        console.error("POST /chuong:", error);
        res.status(500).json({
            success: false,
            message: "Không thể thêm chương.",
        });
    }
});

// Cập nhật chương
router.put("/chuong/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);

        const {
            ma_hoc_phan,
            ma_chuong_cha = null,
            ma_chuong_code,
            ten_chuong,
            mo_ta = "",
            thu_tu_hien_thi = 1,
            trang_thai = "HOAT_DONG",
        } = req.body;

        if (
            !isValidId(id) ||
            !isValidId(ma_hoc_phan) ||
            !String(ma_chuong_code || "").trim() ||
            !String(ten_chuong || "").trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Thông tin chương không hợp lệ.",
            });
        }

        if (
            String(ma_chuong_code).trim().length > 50 ||
            !STATUSES.includes(trang_thai) ||
            !isValidId(thu_tu_hien_thi)
        ) {
            return res.status(400).json({
                success: false,
                message: "Vui lòng kiểm tra mã chương, thứ tự và trạng thái.",
            });
        }

        if (ma_chuong_cha && Number(ma_chuong_cha) === id) {
            return res.status(400).json({
                success: false,
                message: "Một chương không thể là chương cha của chính nó.",
            });
        }

        if (
            !(await checkCourse(ma_hoc_phan)) ||
            !(await checkParentChapter(ma_chuong_cha, ma_hoc_phan))
        ) {
            return res.status(400).json({
                success: false,
                message: "Học phần hoặc chương cha không hợp lệ.",
            });
        }

        const [result] = await db.query(
            `UPDATE chuong_kien_thuc
             SET ma_chuong_cha = ?, ma_chuong_code = ?,
                 ten_chuong = ?, mo_ta = ?,
                 thu_tu_hien_thi = ?, trang_thai = ?
             WHERE ma_chuong = ? AND ma_hoc_phan = ?`,
            [
                ma_chuong_cha ? Number(ma_chuong_cha) : null,
                ma_chuong_code.trim(),
                ten_chuong.trim(),
                mo_ta.trim(),
                Number(thu_tu_hien_thi),
                trang_thai,
                id,
                Number(ma_hoc_phan),
            ],
        );

        const [rows] = await db.query(
            `SELECT ma_chuong FROM chuong_kien_thuc
             WHERE ma_chuong = ? AND ma_hoc_phan = ?`,
            [id, Number(ma_hoc_phan)],
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy chương.",
            });
        }

        res.json({
            success: true,
            message: "Cập nhật chương thành công.",
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Mã chương đã tồn tại trong học phần.",
            });
        }

        console.error("PUT /chuong/:id:", error);
        res.status(500).json({
            success: false,
            message: "Không thể cập nhật chương.",
        });
    }
});

// Cập nhật trạng thái chương
router.patch("/chuong/:id/status", async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { trang_thai } = req.body;

        if (!isValidId(id) || !STATUSES.includes(trang_thai)) {
            return res.status(400).json({
                success: false,
                message: "Thông tin trạng thái không hợp lệ.",
            });
        }

        const [result] = await db.query(
            `UPDATE chuong_kien_thuc
             SET trang_thai = ?
             WHERE ma_chuong = ?`,
            [trang_thai, id],
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy chương.",
            });
        }

        res.json({
            success: true,
            message: "Cập nhật trạng thái chương thành công.",
        });
    } catch (error) {
        console.error("PATCH /chuong/:id/status:", error);
        res.status(500).json({
            success: false,
            message: "Không thể cập nhật trạng thái chương.",
        });
    }
});

// =========================
// QUẢN LÝ CHUẨN ĐẦU RA
// =========================

// Lấy danh sách CĐR theo học phần
router.get("/chuan-dau-ra", async (req, res) => {
    try {
        const { ma_hoc_phan } = req.query;

        if (!isValidId(ma_hoc_phan)) {
            return res.status(400).json({
                success: false,
                message: "Mã học phần không hợp lệ.",
            });
        }

        const [rows] = await db.query(
            `SELECT ma_chuan_dau_ra, ma_hoc_phan,
                    ma_chuan_code, noi_dung_chuan_dau_ra,
                    thu_tu_hien_thi, trang_thai
             FROM chuan_dau_ra
             WHERE ma_hoc_phan = ?
             ORDER BY thu_tu_hien_thi, ma_chuan_dau_ra`,
            [Number(ma_hoc_phan)],
        );

        res.json({ success: true, outcomes: rows });
    } catch (error) {
        console.error("GET /chuan-dau-ra:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải danh sách chuẩn đầu ra.",
        });
    }
});

// Thêm CĐR
router.post("/chuan-dau-ra", async (req, res) => {
    try {
        const {
            ma_hoc_phan,
            ma_chuan_code,
            noi_dung_chuan_dau_ra,
            thu_tu_hien_thi = 1,
            trang_thai = "HOAT_DONG",
        } = req.body;

        if (
            !isValidId(ma_hoc_phan) ||
            !String(ma_chuan_code || "").trim() ||
            !String(noi_dung_chuan_dau_ra || "").trim()
        ) {
            return res.status(400).json({
                success: false,
                message: "Vui lòng nhập đầy đủ thông tin chuẩn đầu ra.",
            });
        }

        if (
            String(ma_chuan_code).trim().length > 50 ||
            !isValidId(thu_tu_hien_thi) ||
            !STATUSES.includes(trang_thai)
        ) {
            return res.status(400).json({
                success: false,
                message: "Thông tin chuẩn đầu ra không hợp lệ.",
            });
        }

        if (!(await checkCourse(ma_hoc_phan))) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy học phần.",
            });
        }

        const [result] = await db.query(
            `INSERT INTO chuan_dau_ra
             (ma_hoc_phan, ma_chuan_code, noi_dung_chuan_dau_ra,
              thu_tu_hien_thi, trang_thai)
             VALUES (?, ?, ?, ?, ?)`,
            [
                Number(ma_hoc_phan),
                ma_chuan_code.trim(),
                noi_dung_chuan_dau_ra.trim(),
                Number(thu_tu_hien_thi),
                trang_thai,
            ],
        );

        res.status(201).json({
            success: true,
            message: "Thêm chuẩn đầu ra thành công.",
            id: result.insertId,
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Mã chuẩn đầu ra đã tồn tại trong học phần.",
            });
        }

        console.error("POST /chuan-dau-ra:", error);
        res.status(500).json({
            success: false,
            message: "Không thể thêm chuẩn đầu ra.",
        });
    }
});

// Cập nhật CĐR
router.put("/chuan-dau-ra/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);

        const {
            ma_hoc_phan,
            ma_chuan_code,
            noi_dung_chuan_dau_ra,
            thu_tu_hien_thi = 1,
            trang_thai = "HOAT_DONG",
        } = req.body;

        if (
            !isValidId(id) ||
            !isValidId(ma_hoc_phan) ||
            !String(ma_chuan_code || "").trim() ||
            !String(noi_dung_chuan_dau_ra || "").trim() ||
            String(ma_chuan_code).trim().length > 50 ||
            !isValidId(thu_tu_hien_thi) ||
            !STATUSES.includes(trang_thai)
        ) {
            return res.status(400).json({
                success: false,
                message: "Thông tin chuẩn đầu ra không hợp lệ.",
            });
        }

        const [result] = await db.query(
            `UPDATE chuan_dau_ra
             SET ma_chuan_code = ?,
                 noi_dung_chuan_dau_ra = ?,
                 thu_tu_hien_thi = ?,
                 trang_thai = ?
             WHERE ma_chuan_dau_ra = ? AND ma_hoc_phan = ?`,
            [
                ma_chuan_code.trim(),
                noi_dung_chuan_dau_ra.trim(),
                Number(thu_tu_hien_thi),
                trang_thai,
                id,
                Number(ma_hoc_phan),
            ],
        );

        const [rows] = await db.query(
            `SELECT ma_chuan_dau_ra FROM chuan_dau_ra
             WHERE ma_chuan_dau_ra = ? AND ma_hoc_phan = ?`,
            [id, Number(ma_hoc_phan)],
        );

        if (!rows.length) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy chuẩn đầu ra.",
            });
        }

        res.json({
            success: true,
            message: "Cập nhật chuẩn đầu ra thành công.",
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Mã chuẩn đầu ra đã được sử dụng.",
            });
        }

        console.error("PUT /chuan-dau-ra/:id:", error);
        res.status(500).json({
            success: false,
            message: "Không thể cập nhật chuẩn đầu ra.",
        });
    }
});

// Cập nhật trạng thái CĐR
router.patch("/chuan-dau-ra/:id/status", async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { trang_thai } = req.body;

        if (!isValidId(id) || !STATUSES.includes(trang_thai)) {
            return res.status(400).json({
                success: false,
                message: "Thông tin trạng thái không hợp lệ.",
            });
        }

        const [result] = await db.query(
            `UPDATE chuan_dau_ra
             SET trang_thai = ?
             WHERE ma_chuan_dau_ra = ?`,
            [trang_thai, id],
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy chuẩn đầu ra.",
            });
        }

        res.json({
            success: true,
            message: "Cập nhật trạng thái chuẩn đầu ra thành công.",
        });
    } catch (error) {
        console.error("PATCH /chuan-dau-ra/:id/status:", error);
        res.status(500).json({
            success: false,
            message: "Không thể cập nhật trạng thái chuẩn đầu ra.",
        });
    }
});

// =========================
// LIÊN KẾT CHƯƠNG - CĐR
// =========================

// Lấy danh sách CĐR đã liên kết với một chương
router.get("/lien-ket", async (req, res) => {
    try {
        const { ma_chuong } = req.query;

        if (!isValidId(ma_chuong)) {
            return res.status(400).json({
                success: false,
                message: "Mã chương không hợp lệ.",
            });
        }

        const [rows] = await db.query(
            `SELECT lk.ma_lien_ket, lk.ma_hoc_phan,
                    lk.ma_chuong, lk.ma_chuan_dau_ra, lk.ghi_chu,
                    cdr.ma_chuan_code, cdr.noi_dung_chuan_dau_ra,
                    cdr.trang_thai AS trang_thai_cdr
             FROM chuong_chuan_dau_ra lk
             INNER JOIN chuan_dau_ra cdr
                ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
                AND cdr.ma_hoc_phan = lk.ma_hoc_phan
             WHERE lk.ma_chuong = ?
             ORDER BY cdr.thu_tu_hien_thi, cdr.ma_chuan_dau_ra`,
            [Number(ma_chuong)],
        );

        res.json({ success: true, links: rows });
    } catch (error) {
        console.error("GET /lien-ket:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tải danh sách liên kết.",
        });
    }
});

// Liên kết chương với CĐR
router.post("/lien-ket", async (req, res) => {
    try {
        const {
            ma_hoc_phan,
            ma_chuong,
            ma_chuan_dau_ra,
            ghi_chu = "",
        } = req.body;

        if (
            !isValidId(ma_hoc_phan) ||
            !isValidId(ma_chuong) ||
            !isValidId(ma_chuan_dau_ra)
        ) {
            return res.status(400).json({
                success: false,
                message: "Thông tin liên kết không hợp lệ.",
            });
        }

        const [chapters] = await db.query(
            `SELECT ma_chuong FROM chuong_kien_thuc
             WHERE ma_chuong = ? AND ma_hoc_phan = ?`,
            [Number(ma_chuong), Number(ma_hoc_phan)],
        );

        const [outcomes] = await db.query(
            `SELECT ma_chuan_dau_ra FROM chuan_dau_ra
             WHERE ma_chuan_dau_ra = ? AND ma_hoc_phan = ?`,
            [Number(ma_chuan_dau_ra), Number(ma_hoc_phan)],
        );

        if (!chapters.length || !outcomes.length) {
            return res.status(400).json({
                success: false,
                message: "Chương và chuẩn đầu ra phải thuộc cùng một học phần.",
            });
        }

        const [result] = await db.query(
            `INSERT INTO chuong_chuan_dau_ra
             (ma_hoc_phan, ma_chuong, ma_chuan_dau_ra, ghi_chu)
             VALUES (?, ?, ?, ?)`,
            [
                Number(ma_hoc_phan),
                Number(ma_chuong),
                Number(ma_chuan_dau_ra),
                ghi_chu.trim(),
            ],
        );

        res.status(201).json({
            success: true,
            message: "Liên kết chương với chuẩn đầu ra thành công.",
            id: result.insertId,
        });
    } catch (error) {
        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message:
                    "Chương này đã được liên kết với chuẩn đầu ra đã chọn.",
            });
        }

        console.error("POST /lien-ket:", error);
        res.status(500).json({
            success: false,
            message: "Không thể tạo liên kết.",
        });
    }
});

// Xóa liên kết chương - CĐR
router.delete("/lien-ket/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!isValidId(id)) {
            return res.status(400).json({
                success: false,
                message: "Mã liên kết không hợp lệ.",
            });
        }

        const [result] = await db.query(
            "DELETE FROM chuong_chuan_dau_ra WHERE ma_lien_ket = ?",
            [id],
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy liên kết.",
            });
        }

        res.json({
            success: true,
            message: "Xóa liên kết thành công.",
        });
    } catch (error) {
        console.error("DELETE /lien-ket/:id:", error);

        // Có thể đang được sử dụng trong chi tiết ma trận đề
        if (error.code === "ER_ROW_IS_REFERENCED_2") {
            return res.status(409).json({
                success: false,
                message:
                    "Không thể xóa liên kết vì đang được sử dụng trong ma trận đề.",
            });
        }

        res.status(500).json({
            success: false,
            message: "Không thể xóa liên kết.",
        });
    }
});

module.exports = router;
