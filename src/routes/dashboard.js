const express = require("express");
const router = express.Router();
const db = require("../db");
const scope = require("../middleware/scope");

// Thống kê Dashboard
router.get("/stats", async (req, res) => {
    // Chỉ số liệu thuộc học phần của giảng viên đang đăng nhập
    const me = [scope.uid(req)];
    const own = (column) => scope.COURSE_FILTER(column);
    try {
        // 1. Thống kê tổng số câu hỏi
        const [[questionRow]] = await db.query(`
            SELECT COUNT(*) AS total
            FROM cau_hoi
            WHERE ${own("ma_hoc_phan")}
        `, me);

        // 2. Thống kê học phần đang hoạt động
        const [[courseRow]] = await db.query(`
            SELECT COUNT(*) AS total
            FROM hoc_phan
            WHERE trang_thai = 'HOAT_DONG' AND ${own("ma_hoc_phan")}
        `, me);

        // 3. Ma trận đang áp dụng: ma trận thi kết thúc học phần (quản trị viên import)
        //    + ma trận giữa kỳ do chính giảng viên lập
        const [[matrixRow]] = await db.query(`
            SELECT COUNT(*) AS total
            FROM ma_tran_de
            WHERE trang_thai = 'DANG_SU_DUNG' AND ${own("ma_hoc_phan")}
              AND nguon <> 'TU_DONG' AND (nguon <> 'GIANG_VIEN' OR nguoi_tao = ?)
        `, [...me, ...me]);

        // 4. Thống kê đề thi: chỉ đề do giảng viên này sinh (một môn có nhiều giảng viên)
        const [[examRow]] = await db.query(`
            SELECT COUNT(*) AS total
            FROM de_thi
            WHERE nguoi_tao = ?
        `, me);

        // 5. Phân bố câu hỏi theo mức độ khó
        const [difficultyRows] = await db.query(`
            SELECT
                muc_do_kho AS level,
                COUNT(*) AS total
            FROM cau_hoi
            WHERE ${own("ma_hoc_phan")}
            GROUP BY muc_do_kho
        `, me);

        // 6. Phân bố câu hỏi theo dạng
        const [typeRows] = await db.query(`
            SELECT
                dang_cau_hoi AS type,
                COUNT(*) AS total
            FROM cau_hoi
            WHERE ${own("ma_hoc_phan")}
            GROUP BY dang_cau_hoi
        `, me);

        // 7. Danh sách 5 đề thi gần đây
        const [recentExams] = await db.query(`
            SELECT
                dt.ma_de_thi,
                dt.ma_phien_ban,
                dt.ten_de_thi,
                dt.trang_thai,
                dt.thoi_diem_sinh_de,
                hp.ten_hoc_phan,
                mt.ten_ma_tran,
                COUNT(chtd.ma_ban_ghi) AS so_cau
            FROM de_thi dt
            LEFT JOIN hoc_phan hp
                ON hp.ma_hoc_phan = dt.ma_hoc_phan
            LEFT JOIN ma_tran_de mt
                ON mt.ma_ma_tran = dt.ma_ma_tran
            LEFT JOIN cau_hoi_trong_de chtd
                ON chtd.ma_de_thi = dt.ma_de_thi
            WHERE dt.nguoi_tao = ?
            GROUP BY
                dt.ma_de_thi,
                dt.ma_phien_ban,
                dt.ten_de_thi,
                dt.trang_thai,
                dt.thoi_diem_sinh_de,
                hp.ten_hoc_phan,
                mt.ten_ma_tran
            ORDER BY dt.ma_de_thi DESC
            LIMIT 5
        `, me);

        // 8. Cảnh báo ma trận có tổng số câu không khớp
        const [alerts] = await db.query(`
            SELECT
                mt.ma_ma_tran,
                mt.ten_ma_tran,
                mt.tong_so_cau_muc_tieu,
                COALESCE(SUM(ct.so_cau_yeu_cau), 0)
                    AS tong_so_cau_o_ma_tran
            FROM ma_tran_de mt
            LEFT JOIN chi_tiet_ma_tran ct
                ON ct.ma_ma_tran = mt.ma_ma_tran
            WHERE mt.trang_thai = 'DANG_SU_DUNG' AND ${own("mt.ma_hoc_phan")}
            GROUP BY
                mt.ma_ma_tran,
                mt.ten_ma_tran,
                mt.tong_so_cau_muc_tieu
            HAVING
                COALESCE(SUM(ct.so_cau_yeu_cau), 0)
                <> mt.tong_so_cau_muc_tieu
            ORDER BY mt.ma_ma_tran DESC
            LIMIT 5
        `, me);

        // 9. Ngân hàng câu hỏi theo từng học phần (cả học phần chưa có câu hỏi)
        const [courseRows] = await db.query(`
            SELECT
                hp.ma_hoc_phan AS id,
                hp.ma_hoc_phan_code AS code,
                hp.ten_hoc_phan AS name,
                COALESCE(SUM(ch.muc_do_kho = 'DE'), 0) AS de,
                COALESCE(SUM(ch.muc_do_kho = 'TRUNG_BINH'), 0) AS tb,
                COALESCE(SUM(ch.muc_do_kho = 'KHO'), 0) AS kho,
                COUNT(ch.ma_cau_hoi) AS total
            FROM hoc_phan hp
            LEFT JOIN cau_hoi ch
                ON ch.ma_hoc_phan = hp.ma_hoc_phan
            WHERE hp.trang_thai = 'HOAT_DONG' AND ${own("hp.ma_hoc_phan")}
            GROUP BY hp.ma_hoc_phan, hp.ma_hoc_phan_code, hp.ten_hoc_phan
            ORDER BY total DESC, hp.ten_hoc_phan
        `, me);

        // 10. Học phần có ma trận đang áp dụng
        const [matrixCourseRows] = await db.query(`
            SELECT DISTINCT hp.ma_hoc_phan_code AS code
            FROM ma_tran_de mt
            JOIN hoc_phan hp ON hp.ma_hoc_phan = mt.ma_hoc_phan
            WHERE mt.trang_thai = 'DANG_SU_DUNG' AND COALESCE(mt.nguon, 'IMPORT') = 'IMPORT'
              AND ${own("mt.ma_hoc_phan")}
            ORDER BY hp.ma_hoc_phan_code
        `, me);

        // 11. Các đợt duyệt đề gần đây (đề gốc + các mã đề duyệt cùng lúc)
        const [batchRows] = await db.query(`
            SELECT
                COALESCE(dt.ten_de_thi, mt.ten_ma_tran) AS name,
                hp.ma_hoc_phan_code AS courseCode,
                mt.tong_so_cau_muc_tieu AS questions,
                mt.thoi_gian_lam_bai_phut AS minutes,
                COUNT(*) AS versions,
                MIN(dt.ma_de_thi) AS firstId,
                MAX(COALESCE(dt.thoi_diem_duyet, dt.thoi_diem_sinh_de)) AS at
            FROM de_thi dt
            JOIN ma_tran_de mt ON mt.ma_ma_tran = dt.ma_ma_tran
            JOIN hoc_phan hp ON hp.ma_hoc_phan = dt.ma_hoc_phan
            WHERE dt.trang_thai IN ('DA_DUYET', 'DA_LUU_TRU') AND dt.nguoi_tao = ?
            GROUP BY
                COALESCE(dt.ten_de_thi, mt.ten_ma_tran),
                dt.ma_ma_tran,
                hp.ma_hoc_phan_code,
                mt.tong_so_cau_muc_tieu,
                mt.thoi_gian_lam_bai_phut,
                DATE_FORMAT(COALESCE(dt.thoi_diem_duyet, dt.thoi_diem_sinh_de), '%Y-%m-%d %H:%i')
            ORDER BY at DESC
            LIMIT 5
        `, me);

        // 12. Trả dữ liệu cho frontend
        res.json({
            success: true,
            stats: {
                questions: Number(questionRow.total),
                courses: Number(courseRow.total),
                matrices: Number(matrixRow.total),
                exams: Number(examRow.total),
            },
            difficulty: difficultyRows,
            types: typeRows,
            recentExams,
            alerts,
            courses: courseRows.map((c) => ({
                id: c.id,
                code: c.code,
                name: c.name,
                de: Number(c.de),
                tb: Number(c.tb),
                kho: Number(c.kho),
                total: Number(c.total),
            })),
            matrixCourses: matrixCourseRows.map((r) => r.code),
            batches: batchRows.map((b) => ({
                name: b.name,
                courseCode: b.courseCode,
                questions: Number(b.questions),
                minutes: Number(b.minutes),
                versions: Number(b.versions),
                firstId: b.firstId,
                at: b.at,
            })),
        });
    } catch (error) {
        console.error("Lỗi truy vấn dashboard:", error);

        res.status(500).json({
            success: false,
            message:
                "Không lấy được dữ liệu Dashboard. Hãy kiểm tra CSDL và cấu hình .env.",
            detail: error.message,
        });
    }
});

module.exports = router;
