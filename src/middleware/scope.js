/* middleware/scope.js — Giới hạn dữ liệu theo phân công giảng dạy
   Một học phần có thể do NHIỀU giảng viên dạy: bảng phan_cong_giang_day (ma_hoc_phan, ma_nguoi_dung)
   do quản trị viên phân công. Giảng viên thấy dữ liệu của các học phần mình được phân công:
   chương, CĐR, câu hỏi, ma trận thi kết thúc học phần (quản trị viên import).
   Riêng ma trận thi giữa kỳ (giảng viên tự lập) và đề thi chỉ người tạo ra mới thấy.
   Quản trị viên thấy mọi học phần.

   Dùng trong route:
     const scope = require("../middleware/scope");
     router.use(scope.guard((req) => [ ["course", req.body.ma_hoc_phan], ... ]));
     ... WHERE ${scope.COURSE_FILTER("q.ma_hoc_phan")}   với tham số scope.uid(req)
*/
const db = require("../db");

const uid = (req) => Number(req.session?.user?.ma_nguoi_dung) || 0;

/* Các học phần người dùng (1 tham số: uid) được làm việc: quản trị viên = mọi học phần,
   giảng viên = học phần được phân công */
const MY_COURSES = `SELECT h_sc.ma_hoc_phan FROM hoc_phan h_sc
      WHERE EXISTS (SELECT 1 FROM nguoi_dung u_sc
                     WHERE u_sc.ma_nguoi_dung = ?
                       AND (u_sc.vai_tro = 'ADMIN'
                            OR EXISTS (SELECT 1 FROM phan_cong_giang_day pc_sc
                                        WHERE pc_sc.ma_hoc_phan = h_sc.ma_hoc_phan
                                          AND pc_sc.ma_nguoi_dung = u_sc.ma_nguoi_dung)))`;

/* Điều kiện SQL: cột mã học phần thuộc phạm vi của người đang đăng nhập (1 tham số: uid) */
const COURSE_FILTER = (column) => `${column} IN (${MY_COURSES})`;

/* Truy vấn tìm học phần (và người tạo, với ma trận / đề) theo từng loại đối tượng */
const OWNER_SQL = {
    course: "SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan = ?",
    chapter: "SELECT ma_hoc_phan FROM chuong_kien_thuc WHERE ma_chuong = ?",
    outcome: "SELECT ma_hoc_phan FROM chuan_dau_ra WHERE ma_chuan_dau_ra = ?",
    link: "SELECT ma_hoc_phan FROM chuong_chuan_dau_ra WHERE ma_lien_ket = ?",
    question: "SELECT ma_hoc_phan FROM cau_hoi WHERE ma_cau_hoi = ?",
    matrix: "SELECT ma_hoc_phan, nguon, nguoi_tao FROM ma_tran_de WHERE ma_ma_tran = ?",
    exam: "SELECT ma_hoc_phan, nguoi_tao FROM de_thi WHERE ma_de_thi = ?",
};

const NOT_FOUND = {
    course: "Không tìm thấy học phần.",
    chapter: "Không tìm thấy chương.",
    outcome: "Không tìm thấy chuẩn đầu ra.",
    link: "Không tìm thấy liên kết chương – chuẩn đầu ra.",
    question: "Không tìm thấy câu hỏi.",
    matrix: "Không tìm thấy ma trận.",
    exam: "Không tìm thấy đề thi.",
};

const isId = (v) => Number.isInteger(Number(v)) && Number(v) > 0;

/* Người dùng có phải quản trị viên không (đọc từ CSDL để không tin dữ liệu phiên cũ) */
async function isAdmin(userId, conn = db) {
    const [rows] = await conn.query(
        "SELECT vai_tro FROM nguoi_dung WHERE ma_nguoi_dung = ?",
        [Number(userId) || 0],
    );
    return rows.length > 0 && rows[0].vai_tro === "ADMIN";
}

/* Giảng viên có được phân công dạy học phần không */
async function teaches(courseId, userId, conn = db) {
    const [rows] = await conn.query(
        "SELECT 1 FROM phan_cong_giang_day WHERE ma_hoc_phan = ? AND ma_nguoi_dung = ?",
        [Number(courseId) || 0, Number(userId) || 0],
    );
    return rows.length > 0;
}

/* true nếu người dùng được làm việc với đối tượng; false nếu không tồn tại hoặc ngoài phạm vi.
   - Học phần và dữ liệu của học phần: được phân công dạy học phần đó.
   - Đề thi: chỉ người tạo đề.
   - Ma trận giữa kỳ (nguon = GIANG_VIEN): chỉ giảng viên lập ra nó. */
async function owns(kind, id, userId, conn = db) {
    if (!isId(id)) return false;
    const [rows] = await conn.query(OWNER_SQL[kind], [Number(id)]);
    if (!rows.length) return false;
    if (await isAdmin(userId, conn)) return true;
    const row = rows[0];
    if (kind === "exam") return Number(row.nguoi_tao) === Number(userId);
    if (kind === "matrix" && row.nguon === "GIANG_VIEN" && Number(row.nguoi_tao) !== Number(userId))
        return false;
    return teaches(row.ma_hoc_phan, userId, conn);
}

/* Middleware: checks(req) trả về danh sách [loại, mã] cần kiểm tra.
   Mã rỗng / không hợp lệ thì bỏ qua (để route tự báo lỗi nhập liệu).
   Không thuộc giảng viên -> 404 (không để lộ dữ liệu của người khác). */
function guard(checks) {
    return async (req, res, next) => {
        try {
            const list = (checks(req) || []).filter(([, id]) => isId(id));
            for (const [kind, id] of list) {
                if (!(await owns(kind, id, uid(req)))) {
                    return res.status(404).json({
                        success: false,
                        message: NOT_FOUND[kind],
                        errors: [],
                    });
                }
            }
            next();
        } catch (err) {
            console.error("[scope] Lỗi kiểm tra quyền:", err.message);
            res.status(500).json({
                success: false,
                message: "Không kiểm tra được quyền truy cập dữ liệu.",
            });
        }
    };
}

/* Mã ở đường dẫn dạng /:id hoặc /tien-to/:id (không phải số thì trả null) */
function idAfter(req, prefix = "") {
    const path = String(req.path || req.url || "").split("?")[0];
    const parts = path.split("/").filter(Boolean);
    const start = prefix ? parts.indexOf(prefix) + 1 : 0;
    if (prefix && start === 0) return null;
    const value = parts[start];
    return isId(value) ? Number(value) : null;
}

module.exports = { uid, MY_COURSES, COURSE_FILTER, owns, guard, idAfter, isId, isAdmin, teaches };
