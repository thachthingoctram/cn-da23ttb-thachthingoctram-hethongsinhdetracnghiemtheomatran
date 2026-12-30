/* middleware/auth.js — Đăng nhập, phiên làm việc và phân quyền cho QuizMatrix
   Không cần cài thêm thư viện: dùng crypto có sẵn của Node.js.

   - Mật khẩu băm bằng scrypt:      scrypt$<salt>$<hash>
   - Phiên đăng nhập là cookie ký HMAC (examgen_sid), chứa mã người dùng,
     dấu vân tay mật khẩu và hạn dùng. Đổi / đặt lại mật khẩu là phiên cũ hết hiệu lực.
   - Mỗi request đọc lại người dùng từ CSDL nên khoá tài khoản có hiệu lực ngay.
*/
const crypto = require("crypto");
const outcomeCode = require("../lib/outcome-code");
const db = require("../db");

const COOKIE_NAME = "examgen_sid";
const SESSION_HOURS = 8; // phiên thường
const REMEMBER_DAYS = 14; // khi chọn "Ghi nhớ đăng nhập"
const ROLES = { ADMIN: "ADMIN", GIANG_VIEN: "GIANG_VIEN" };
const ROLE_LABEL = { ADMIN: "Quản trị viên", GIANG_VIEN: "Giảng viên" };

/* Khoá ký phiên: đặt SESSION_SECRET trong .env để phiên không mất khi khởi động lại */
let SECRET = process.env.SESSION_SECRET;
if (!SECRET || SECRET.length < 32) {
    SECRET = crypto.randomBytes(48).toString("hex");
    console.warn(
        "[auth] Chưa có SESSION_SECRET (>= 32 ký tự) trong .env — dùng khoá tạm, mọi người sẽ bị đăng xuất khi server khởi động lại.",
    );
}

/* ---------------- Mật khẩu ---------------- */
function hashPassword(password) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(String(password), salt, 64).toString("hex");
    return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
    const parts = String(stored || "").split("$");
    if (parts.length !== 3 || parts[0] !== "scrypt") return false;
    const [, salt, hash] = parts;
    const expected = Buffer.from(hash, "hex");
    const actual = crypto.scryptSync(String(password), salt, expected.length);
    return (
        expected.length === actual.length &&
        crypto.timingSafeEqual(expected, actual)
    );
}

const isRealHash = (stored) => String(stored || "").startsWith("scrypt$");

/* Mật khẩu: >= 8 ký tự, có chữ và số */
function passwordProblem(password) {
    const p = String(password || "");
    if (p.length < 8) return "Mật khẩu phải có ít nhất 8 ký tự.";
    if (p.length > 72) return "Mật khẩu tối đa 72 ký tự.";
    if (!/[A-Za-z]/.test(p) || !/\d/.test(p))
        return "Mật khẩu phải có cả chữ và số.";
    return null;
}

/* Mật khẩu tạm dễ đọc (bỏ các ký tự dễ nhầm 0/O, 1/l/I) */
function generatePassword(length = 10) {
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lower = "abcdefghijkmnpqrstuvwxyz";
    const digits = "23456789";
    const all = upper + lower + digits;
    const pick = (set) => set[crypto.randomInt(set.length)];
    const chars = [pick(upper), pick(lower), pick(digits)];
    while (chars.length < length) chars.push(pick(all));
    for (let i = chars.length - 1; i > 0; i -= 1) {
        const j = crypto.randomInt(i + 1);
        [chars[i], chars[j]] = [chars[j], chars[i]];
    }
    return chars.join("");
}

/* ---------------- Phiên (cookie ký) ---------------- */
const b64 = (buf) => Buffer.from(buf).toString("base64url");
const sign = (data) =>
    crypto.createHmac("sha256", SECRET).update(data).digest("base64url");
/* Dấu vân tay của mật khẩu: đổi mật khẩu là token cũ không còn khớp */
const fingerprint = (storedHash) =>
    crypto
        .createHash("sha256")
        .update(String(storedHash))
        .digest("base64url")
        .slice(0, 16);

function createToken(user, remember) {
    const ttl = remember
        ? REMEMBER_DAYS * 24 * 3600 * 1000
        : SESSION_HOURS * 3600 * 1000;
    const payload = b64(
        JSON.stringify({
            uid: Number(user.ma_nguoi_dung),
            fp: fingerprint(user.mat_khau_bam),
            exp: Date.now() + ttl,
        }),
    );
    return { token: `${payload}.${sign(payload)}`, ttl };
}

function readToken(token) {
    const [payload, signature] = String(token || "").split(".");
    if (!payload || !signature) return null;
    const expected = sign(payload);
    if (
        expected.length !== signature.length ||
        !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))
    ) {
        return null;
    }
    try {
        const data = JSON.parse(Buffer.from(payload, "base64url").toString());
        if (!data.uid || !data.exp || data.exp < Date.now()) return null;
        return data;
    } catch {
        return null;
    }
}

function parseCookies(header) {
    const out = {};
    String(header || "")
        .split(";")
        .forEach((part) => {
            const i = part.indexOf("=");
            if (i < 0) return;
            const key = part.slice(0, i).trim();
            if (key) out[key] = decodeURIComponent(part.slice(i + 1).trim());
        });
    return out;
}

function setSessionCookie(req, res, user, remember) {
    const { token, ttl } = createToken(user, remember);
    const secure =
        req.secure || req.headers["x-forwarded-proto"] === "https"
            ? "; Secure"
            : "";
    res.setHeader(
        "Set-Cookie",
        `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax${secure}` +
            (remember ? `; Max-Age=${Math.floor(ttl / 1000)}` : ""),
    );
}

function clearSessionCookie(res) {
    res.setHeader(
        "Set-Cookie",
        `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
    );
}

/* Thông tin người dùng gửi về trình duyệt (không có mật khẩu) */
function publicUser(u) {
    return {
        ma_nguoi_dung: Number(u.ma_nguoi_dung),
        ho_ten: u.ho_ten,
        email: u.email,
        ten_dang_nhap: u.ten_dang_nhap,
        vai_tro: u.vai_tro,
        ten_vai_tro: ROLE_LABEL[u.vai_tro] || u.vai_tro,
        ma_don_vi: u.ma_don_vi ?? null,
        ten_don_vi: u.ten_don_vi ?? null,
        doi_mat_khau: Boolean(Number(u.doi_mat_khau)),
    };
}

/* Gắn req.session.user nếu cookie hợp lệ và tài khoản còn hoạt động */
async function loadUser(req, res, next) {
    req.session = { user: null };
    const data = readToken(parseCookies(req.headers.cookie)[COOKIE_NAME]);
    if (!data) return next();
    try {
        const [rows] = await db.query(
            `SELECT nd.*, dv.ten_don_vi
               FROM nguoi_dung nd
               LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
              WHERE nd.ma_nguoi_dung = ?`,
            [data.uid],
        );
        const user = rows[0];
        if (
            user &&
            user.trang_thai === "HOAT_DONG" &&
            fingerprint(user.mat_khau_bam) === data.fp
        ) {
            req.session.user = publicUser(user);
        } else {
            clearSessionCookie(res);
        }
    } catch (err) {
        console.error("[auth] Không đọc được phiên:", err.message);
    }
    next();
}

/* ---------------- Phân quyền ---------------- */
const homeOf = (user) =>
    user?.vai_tro === ROLES.ADMIN ? "/admin/" : "/hocphan.html";

/* API: chưa đăng nhập -> 401, sai vai trò -> 403, chưa đổi mật khẩu lần đầu -> 403 */
function requireApi(...roles) {
    return (req, res, next) => {
        const user = req.session?.user;
        if (!user) {
            return res.status(401).json({
                success: false,
                code: "UNAUTHENTICATED",
                message: "Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.",
            });
        }
        if (user.doi_mat_khau) {
            return res.status(403).json({
                success: false,
                code: "MUST_CHANGE_PASSWORD",
                message: "Bạn cần đổi mật khẩu lần đầu trước khi sử dụng.",
            });
        }
        if (roles.length && !roles.includes(user.vai_tro)) {
            return res.status(403).json({
                success: false,
                code: "FORBIDDEN",
                message: "Tài khoản của bạn không có quyền thực hiện thao tác này.",
            });
        }
        next();
    };
}

/* Trang HTML: điều hướng về trang đăng nhập / trang phù hợp với vai trò */
const PUBLIC_PAGES = new Set(["/login.html"]);
const ANY_USER_PAGES = new Set(["/doi-mat-khau.html"]);

function guardPages(req, res, next) {
    if (req.method !== "GET" || req.path.startsWith("/api/")) return next();
    const p = req.path;
    const ext = (p.match(/\.[a-z0-9]+$/i) || [""])[0].toLowerCase();
    // Tài nguyên tĩnh (css, js, ảnh, components...) không chặn
    if (ext && ext !== ".html") return next();
    if (p.startsWith("/components/")) return next();

    const user = req.session?.user;
    if (PUBLIC_PAGES.has(p)) {
        return user && !user.doi_mat_khau
            ? res.redirect(homeOf(user))
            : next();
    }
    if (!user) {
        const nextUrl = encodeURIComponent(req.originalUrl);
        return res.redirect(`/login.html?next=${nextUrl}`);
    }
    if (user.doi_mat_khau && !ANY_USER_PAGES.has(p)) {
        return res.redirect("/doi-mat-khau.html?first=1");
    }
    if (ANY_USER_PAGES.has(p)) return next();

    // Hai khu tách riêng: quản trị viên chỉ ở /admin/, giảng viên không vào /admin/
    const isAdminPage = p === "/admin" || p.startsWith("/admin/");
    if (user.vai_tro === ROLES.ADMIN) {
        if (p === "/donvi.html") return res.redirect("/admin/donvi.html");
        if (!isAdminPage || p === "/admin") return res.redirect("/admin/");
        return next();
    }
    if (isAdminPage || p === "/donvi.html") return res.redirect(homeOf(user));
    next();
}

/* ---------------- Chống dò mật khẩu ---------------- */
const attempts = new Map(); // key -> { count, until }
const MAX_FAILS = 5;
const LOCK_MINUTES = 5;

function loginBlocked(key) {
    const a = attempts.get(key);
    if (!a || !a.until) return 0;
    const left = a.until - Date.now();
    if (left <= 0) {
        attempts.delete(key);
        return 0;
    }
    return Math.ceil(left / 60000);
}
function loginFailed(key) {
    const a = attempts.get(key) || { count: 0, until: 0 };
    a.count += 1;
    if (a.count >= MAX_FAILS) {
        a.until = Date.now() + LOCK_MINUTES * 60000;
        a.count = 0;
    }
    attempts.set(key, a);
}
const loginSucceeded = (key) => attempts.delete(key);

/* ---------------- Cập nhật CSDL cho phần đăng nhập ---------------- */
/* Thêm cột còn thiếu (chạy an toàn nhiều lần) và đặt mật khẩu ban đầu cho tài khoản mẫu */
async function ensureAuthSchema() {
    const [cols] = await db.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'nguoi_dung'`,
    );
    const have = new Set(cols.map((c) => c.COLUMN_NAME));
    const add = [];
    if (!have.has("ma_don_vi"))
        add.push("ADD COLUMN ma_don_vi BIGINT UNSIGNED NULL AFTER vai_tro");
    if (!have.has("doi_mat_khau"))
        add.push(
            "ADD COLUMN doi_mat_khau TINYINT(1) NOT NULL DEFAULT 0 AFTER trang_thai",
        );
    if (!have.has("lan_dang_nhap_cuoi"))
        add.push("ADD COLUMN lan_dang_nhap_cuoi DATETIME NULL AFTER doi_mat_khau");
    if (!have.has("nguoi_cap_tai_khoan"))
        add.push(
            "ADD COLUMN nguoi_cap_tai_khoan BIGINT UNSIGNED NULL AFTER lan_dang_nhap_cuoi",
        );
    if (add.length) {
        await db.query(`ALTER TABLE nguoi_dung ${add.join(", ")}`);
        console.log(`[auth] Đã thêm ${add.length} cột cho bảng nguoi_dung.`);
    }
    if (!have.has("ma_don_vi")) {
        await db
            .query(
                `ALTER TABLE nguoi_dung ADD CONSTRAINT fk_nguoi_dung_don_vi
                   FOREIGN KEY (ma_don_vi) REFERENCES don_vi(ma_don_vi)
                   ON UPDATE CASCADE ON DELETE SET NULL`,
            )
            .catch((e) => console.warn("[auth] Không thêm được khoá ngoại don_vi:", e.message));
    }

    // Tài khoản mẫu còn mật khẩu tạm (TEMP_HASH...): đặt mật khẩu ban đầu, bắt đổi khi đăng nhập
    const defaults = {
        ADMIN: process.env.ADMIN_DEFAULT_PASSWORD || "Admin@123",
        GIANG_VIEN: process.env.LECTURER_DEFAULT_PASSWORD || "Giangvien@123",
    };
    const [temp] = await db.query(
        "SELECT ma_nguoi_dung, ten_dang_nhap, vai_tro, mat_khau_bam FROM nguoi_dung",
    );
    for (const u of temp.filter((x) => !isRealHash(x.mat_khau_bam))) {
        const password = defaults[u.vai_tro] || defaults.GIANG_VIEN;
        await db.query(
            "UPDATE nguoi_dung SET mat_khau_bam = ?, doi_mat_khau = 1 WHERE ma_nguoi_dung = ?",
            [hashPassword(password), u.ma_nguoi_dung],
        );
        console.log(
            `[auth] Tài khoản "${u.ten_dang_nhap}" (${u.vai_tro}) dùng mật khẩu ban đầu: ${password} — sẽ được yêu cầu đổi khi đăng nhập.`,
        );
    }

    await ensureOwnershipSchema();
    await ensureTeachingSchema();
    await ensureMatrixSchema();

    // Chưa có quản trị viên nào thì tạo một tài khoản admin
    const [admins] = await db.query(
        "SELECT COUNT(*) AS n FROM nguoi_dung WHERE vai_tro = 'ADMIN'",
    );
    if (!Number(admins[0].n)) {
        await db.query(
            `INSERT INTO nguoi_dung (email, ten_dang_nhap, mat_khau_bam, ho_ten, vai_tro, trang_thai, doi_mat_khau)
             VALUES ('admin@examgen.vn', 'admin', ?, 'Quản trị viên', 'ADMIN', 'HOAT_DONG', 1)`,
            [hashPassword(defaults.ADMIN)],
        );
        console.log(
            `[auth] Đã tạo tài khoản quản trị "admin" với mật khẩu ban đầu: ${defaults.ADMIN}`,
        );
    }
}

/* Học phần thuộc về giảng viên tạo ra nó; mã học phần duy nhất theo giảng viên,
   mã câu hỏi duy nhất trong từng học phần. Chạy an toàn nhiều lần. */
async function uniqueIndexes(table) {
    const [rows] = await db.query(
        `SELECT INDEX_NAME AS name,
                GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
           FROM information_schema.STATISTICS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND NON_UNIQUE = 0
          GROUP BY INDEX_NAME`,
        [table],
    );
    return rows;
}
async function swapUnique(table, oldCols, newName, newCols) {
    const indexes = await uniqueIndexes(table);
    if (!indexes.some((i) => i.cols === newCols)) {
        await db.query(`ALTER TABLE ${table} ADD UNIQUE KEY ${newName} (${newCols})`);
        console.log(`[scope] Thêm ràng buộc duy nhất ${table}(${newCols}).`);
    }
    for (const index of indexes.filter((i) => i.cols === oldCols && i.name !== "PRIMARY")) {
        await db.query(`ALTER TABLE ${table} DROP INDEX \`${index.name}\``);
        console.log(`[scope] Bỏ ràng buộc duy nhất toàn hệ thống ${table}(${oldCols}).`);
    }
}
/* Ma trận do quản trị viên import: thêm cột Ngành/Mã lớp theo mẫu ma trận đề thi */
async function ensureMatrixSchema() {
    const [cols] = await db.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ma_tran_de'`,
    );
    if (cols.length && !cols.some((c) => c.COLUMN_NAME === "nganh_ma_lop")) {
        await db.query(
            "ALTER TABLE ma_tran_de ADD COLUMN nganh_ma_lop VARCHAR(255) NULL AFTER tong_so_cau_muc_tieu",
        );
        console.log("[matran] Đã thêm cột ma_tran_de.nganh_ma_lop.");
    }
    // Ma trận tự lập từ ngân hàng khi giảng viên "sinh đề nhanh": nguon = 'TU_DONG'
    if (cols.length && !cols.some((c) => c.COLUMN_NAME === "nguon")) {
        await db.query(
            "ALTER TABLE ma_tran_de ADD COLUMN nguon VARCHAR(20) NOT NULL DEFAULT 'IMPORT' AFTER trang_thai",
        );
        console.log("[matran] Đã thêm cột ma_tran_de.nguon.");
    }
    // Cột cũ ma_tran_de.muc_dich (giữ để không đổi cấu trúc CSDL; luồng hiện tại không dùng)
    if (cols.length && !cols.some((c) => c.COLUMN_NAME === "muc_dich")) {
        await db.query(
            "ALTER TABLE ma_tran_de ADD COLUMN muc_dich VARCHAR(20) NOT NULL DEFAULT 'THI' AFTER nguon",
        );
        await db.query("UPDATE ma_tran_de SET muc_dich = 'KIEM_TRA' WHERE nguon = 'TU_DONG'");
        console.log("[matran] Đã thêm cột ma_tran_de.muc_dich.");
    }
    // Tên đề thi / bài kiểm tra do giảng viên đặt khi duyệt và lưu
    const [examCols] = await db.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'de_thi'`,
    );
    if (examCols.length && !examCols.some((c) => c.COLUMN_NAME === "ten_de_thi")) {
        await db.query("ALTER TABLE de_thi ADD COLUMN ten_de_thi VARCHAR(255) NULL AFTER ma_phien_ban");
        console.log("[dethi] Đã thêm cột de_thi.ten_de_thi.");
    }
    // Lưu đề = duyệt và cố định: đề "Đã sinh" (đã lưu) của phiên bản trước coi như đã duyệt
    const [r] = await db.query(
        `UPDATE de_thi
            SET trang_thai = 'DA_DUYET',
                thoi_diem_duyet = COALESCE(thoi_diem_duyet, thoi_diem_sinh_de, NOW())
          WHERE trang_thai = 'DA_SINH'`,
    );
    if (r.affectedRows)
        console.log(`[dethi] Đã chuyển ${r.affectedRows} đề đã lưu sang "Đã duyệt" (lưu = duyệt và cố định).`);
    await ensureOutcomeLetterCodes();
    await ensureNumericExamCodes();
    await ensureBm02QuestionCodes();
}

/* Mã câu hỏi đồng bộ theo mẫu BM02: [Mã CĐR][Loại hình I/II/III/IV][Mức độ 1/2/3]-[STT].
   Câu hỏi còn mã kiểu cũ (vd. CSDL-Q001, Q0005) được đổi sang mã BM02 theo CĐR, loại hình và
   mức độ của chính câu đó; STT nối tiếp mã BM02 đã có trong học phần, giữ thứ tự mã cũ.
   Mã đã đúng dạng BM02 giữ nguyên. Bản chụp nội dung trong đề đã duyệt cũng đổi theo. */
const BM02_TYPE = { NHIEU_LUA_CHON: "I", DUNG_SAI: "II", GHEP_HOP: "III", DIEN_KHUYET: "IV" };
const BM02_LEVEL = { DE: "1", TRUNG_BINH: "2", KHO: "3" };
const BM02_SHAPE = /^[A-Z]{1,2}(?:IV|III|II|I)[123]-\d+$/i;
async function ensureBm02QuestionCodes() {
    const [rows] = await db.query(
        `SELECT q.ma_cau_hoi AS id, q.ma_hoc_phan AS courseId, q.ma_cau_hoi_code AS code,
                q.dang_cau_hoi AS type, q.muc_do_kho AS level, cdr.ma_chuan_code AS outcome
           FROM cau_hoi q
           LEFT JOIN chuong_chuan_dau_ra lk ON lk.ma_lien_ket = q.ma_lien_ket_chuong_cdr
           LEFT JOIN chuan_dau_ra cdr       ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra`,
    );
    const byCourse = new Map();
    rows.forEach((r) => {
        if (!byCourse.has(r.courseId)) byCourse.set(r.courseId, []);
        byCourse.get(r.courseId).push(r);
    });
    const prefixOf = (r) => {
        const o = String(r.outcome || "").trim().toUpperCase();
        if (!/^[A-Z]{1,2}$/.test(o) || !BM02_TYPE[r.type] || !BM02_LEVEL[r.level]) return null;
        return `${o}${BM02_TYPE[r.type]}${BM02_LEVEL[r.level]}-`;
    };
    let changed = 0;
    for (const list of byCourse.values()) {
        const old = list
            .filter((r) => !BM02_SHAPE.test(String(r.code || "")) && prefixOf(r))
            .sort((a, b) => String(a.code).localeCompare(String(b.code), "vi", { numeric: true }) || a.id - b.id);
        if (!old.length) continue;
        const taken = new Set(list.filter((r) => !old.includes(r)).map((r) => String(r.code).toUpperCase()));
        const maxOf = new Map();
        const plan = old.map((r) => {
            const prefix = prefixOf(r);
            if (!maxOf.has(prefix)) {
                let max = 0;
                taken.forEach((c) => {
                    if (c.startsWith(prefix)) {
                        const n = Number(c.slice(prefix.length));
                        if (Number.isInteger(n)) max = Math.max(max, n);
                    }
                });
                maxOf.set(prefix, max);
            }
            let n = maxOf.get(prefix);
            let code;
            do code = `${prefix}${++n}`;
            while (taken.has(code));
            maxOf.set(prefix, n);
            taken.add(code);
            return { id: r.id, code };
        });
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            // Mã tạm trước để không đụng ràng buộc UNIQUE (ma_hoc_phan, ma_cau_hoi_code)
            for (const p of plan)
                await conn.query("UPDATE cau_hoi SET ma_cau_hoi_code = ? WHERE ma_cau_hoi = ?", [`~TMP${p.id}`, p.id]);
            for (const p of plan) {
                await conn.query("UPDATE cau_hoi SET ma_cau_hoi_code = ? WHERE ma_cau_hoi = ?", [p.code, p.id]);
                await conn.query(
                    `UPDATE cau_hoi_trong_de
                        SET ban_chup_noi_dung = JSON_SET(ban_chup_noi_dung, '$.ma_cau_hoi_code', ?)
                      WHERE ma_cau_hoi = ? AND ban_chup_noi_dung IS NOT NULL AND JSON_VALID(ban_chup_noi_dung)`,
                    [p.code, p.id],
                );
                changed++;
            }
            await conn.commit();
        } catch (err) {
            await conn.rollback();
            console.error("[cau-hoi] Không đổi được mã câu hỏi sang mẫu BM02:", err.message);
        } finally {
            conn.release();
        }
    }
    if (changed) console.log(`[cau-hoi] Đã đổi ${changed} mã câu hỏi kiểu cũ sang mẫu BM02 (vd. AI1-1).`);
}

/* Mã đề dạng số theo từng lần duyệt: lần 1 -> 101 (đề gốc), 102, 103…; lần 2 -> 201, 202…
   Đề lưu theo kiểu cũ (GOC_01 / PHIEN_BAN_01…) được đổi sang dạng này: mỗi lần duyệt
   (cùng ma trận, cùng tên đề, cùng thời điểm duyệt) là một nhóm, xếp theo thời gian; đề gốc
   nhận đuôi 01, các mã đề còn lại nhận 02, 03… theo thứ tự cũ. Mã dạng số đã có giữ nguyên. */
async function ensureNumericExamCodes() {
    const [rows] = await db.query(
        `SELECT ma_de_thi AS id, ma_ma_tran AS matrixId, ma_phien_ban AS code,
                COALESCE(ten_de_thi, '') AS name,
                DATE_FORMAT(COALESCE(thoi_diem_duyet, thoi_diem_sinh_de), '%Y-%m-%d %H:%i') AS at
           FROM de_thi
          ORDER BY ma_ma_tran, COALESCE(thoi_diem_duyet, thoi_diem_sinh_de), ma_de_thi`,
    );
    const isOld = (c) => /^(GOC|PHIEN_BAN)_\d+$/i.test(String(c));
    if (!rows.some((r) => isOld(r.code))) return;

    const byMatrix = new Map();
    rows.forEach((r) => {
        if (!byMatrix.has(r.matrixId)) byMatrix.set(r.matrixId, []);
        byMatrix.get(r.matrixId).push(r);
    });
    let changed = 0;
    for (const list of byMatrix.values()) {
        if (!list.some((r) => isOld(r.code))) continue;
        // Gom theo lần duyệt, giữ thứ tự thời gian
        const batches = [];
        const index = new Map();
        list.forEach((r) => {
            const key = `${r.name}|${r.at}`;
            if (!index.has(key)) {
                index.set(key, batches.length);
                batches.push([]);
            }
            batches[index.get(key)].push(r);
        });
        const plan = [];
        let counter = 0;
        for (const batch of batches) {
            const numeric = batch.map((r) => /^(\d+)\d{2}$/.exec(String(r.code))).filter(Boolean);
            if (!batch.some((r) => isOld(r.code))) {
                numeric.forEach((m) => (counter = Math.max(counter, Number(m[1]))));
                continue;
            }
            counter += 1;
            const num = (c) => Number((/(\d+)$/.exec(String(c)) || [0, 0])[1]);
            const base = batch.filter((r) => /^GOC_/i.test(String(r.code)));
            const rest = batch
                .filter((r) => !/^GOC_/i.test(String(r.code)))
                .sort((a, b) => num(a.code) - num(b.code) || a.id - b.id);
            let seq = 1;
            base.slice(0, 1).forEach((r) => plan.push({ id: r.id, code: `${counter}01` }));
            [...base.slice(1), ...rest].forEach((r) => plan.push({ id: r.id, code: `${counter}${String(++seq).padStart(2, "0")}` }));
        }
        if (!plan.length) continue;
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            // Mã tạm trước để không đụng ràng buộc UNIQUE (ma_ma_tran, ma_phien_ban)
            for (const p of plan) await conn.query("UPDATE de_thi SET ma_phien_ban = ? WHERE ma_de_thi = ?", [`~TMP${p.id}`, p.id]);
            for (const p of plan) await conn.query("UPDATE de_thi SET ma_phien_ban = ? WHERE ma_de_thi = ?", [p.code, p.id]);
            await conn.commit();
            changed += plan.length;
        } catch (err) {
            await conn.rollback().catch(() => {});
            console.error("[dethi] Không đổi được mã đề sang dạng số:", err.message);
        } finally {
            conn.release();
        }
    }
    if (changed) console.log(`[dethi] Đã đổi ${changed} mã đề kiểu cũ (GOC_/PHIEN_BAN_) sang dạng số 101, 102… theo từng lần duyệt.`);
}

/* Mã CĐR theo mẫu của khoa: A, B, C, … Mã kiểu cũ (VD: CTDL_CDR01) được đổi sang chữ cái chưa dùng
   tiếp theo trong học phần, theo thứ tự hiển thị. Mã đã là chữ cái giữ nguyên. Câu hỏi, ma trận,
   liên kết chương – CĐR dùng khoá số nên không bị ảnh hưởng; đề đã duyệt giữ mã cũ trong bản chụp. */
async function ensureOutcomeLetterCodes() {
    const [rows] = await db.query(
        `SELECT ma_chuan_dau_ra AS id, ma_hoc_phan AS courseId, ma_chuan_code AS code
           FROM chuan_dau_ra
          ORDER BY ma_hoc_phan, thu_tu_hien_thi, ma_chuan_dau_ra`,
    );
    const byCourse = new Map();
    rows.forEach((r) => {
        if (!byCourse.has(r.courseId)) byCourse.set(r.courseId, []);
        byCourse.get(r.courseId).push(r);
    });
    let changed = 0;
    for (const list of byCourse.values()) {
        const old = list.filter((r) => !outcomeCode.isOutcomeCode(r.code));
        if (!old.length) continue;
        const used = list.filter((r) => outcomeCode.isOutcomeCode(r.code)).map((r) => outcomeCode.normalize(r.code));
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            // Mã tạm trước để không đụng ràng buộc UNIQUE (ma_hoc_phan, ma_chuan_code)
            for (const r of old)
                await conn.query("UPDATE chuan_dau_ra SET ma_chuan_code = ? WHERE ma_chuan_dau_ra = ?", [`~TMP${r.id}`, r.id]);
            for (const r of old) {
                const next = outcomeCode.nextOutcomeCode(used);
                if (!next) break;
                used.push(next);
                await conn.query("UPDATE chuan_dau_ra SET ma_chuan_code = ? WHERE ma_chuan_dau_ra = ?", [next, r.id]);
                changed++;
            }
            await conn.commit();
        } catch (err) {
            await conn.rollback().catch(() => {});
            console.error("[cdr] Không đổi được mã CĐR sang A, B, C:", err.message);
        } finally {
            conn.release();
        }
    }
    if (changed) console.log(`[cdr] Đã đổi ${changed} mã CĐR kiểu cũ sang dạng chữ cái A, B, C… theo mẫu của khoa.`);
}

async function ensureOwnershipSchema() {
    const [cols] = await db.query(
        `SELECT COLUMN_NAME FROM information_schema.COLUMNS
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'hoc_phan'`,
    );
    if (!cols.some((c) => c.COLUMN_NAME === "nguoi_tao")) {
        await db.query(
            "ALTER TABLE hoc_phan ADD COLUMN nguoi_tao BIGINT UNSIGNED NULL AFTER ma_don_vi",
        );
        await db
            .query(
                `ALTER TABLE hoc_phan ADD CONSTRAINT fk_hoc_phan_nguoi_tao
                   FOREIGN KEY (nguoi_tao) REFERENCES nguoi_dung(ma_nguoi_dung)
                   ON UPDATE CASCADE ON DELETE SET NULL`,
            )
            .catch((e) => console.warn("[scope] Không thêm được khoá ngoại hoc_phan.nguoi_tao:", e.message));
        console.log("[scope] Đã thêm cột hoc_phan.nguoi_tao.");
    }
    // Học phần chưa có chủ (dữ liệu mẫu cũ) -> giao cho tài khoản giảng viên đầu tiên
    const [[first]] = await db.query(
        "SELECT ma_nguoi_dung, ten_dang_nhap FROM nguoi_dung WHERE vai_tro = 'GIANG_VIEN' ORDER BY ma_nguoi_dung LIMIT 1",
    );
    if (first) {
        const [r] = await db.query(
            "UPDATE hoc_phan SET nguoi_tao = ? WHERE nguoi_tao IS NULL",
            [first.ma_nguoi_dung],
        );
        if (r.affectedRows)
            console.log(
                `[scope] ${r.affectedRows} học phần cũ chưa có người phụ trách -> giao cho "${first.ten_dang_nhap}".`,
            );
    }
    await swapUnique("hoc_phan", "ma_hoc_phan_code", "uq_hoc_phan_nguoi_tao_code", "nguoi_tao,ma_hoc_phan_code");
    await swapUnique("cau_hoi", "ma_cau_hoi_code", "uq_cau_hoi_hoc_phan_code", "ma_hoc_phan,ma_cau_hoi_code");
}

/* Phân công giảng dạy: một học phần do nhiều giảng viên dạy.
   Bảng mới phan_cong_giang_day; lần đầu tạo bảng thì chuyển "giảng viên phụ trách" cũ
   (hoc_phan.nguoi_tao) sang thành phân công để giảng viên không mất học phần đang dạy. */
async function ensureTeachingSchema() {
    const [[t]] = await db.query(
        `SELECT COUNT(*) AS n FROM information_schema.TABLES
          WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'phan_cong_giang_day'`,
    );
    if (Number(t.n)) return;
    await db.query(
        `CREATE TABLE phan_cong_giang_day (
            ma_hoc_phan BIGINT UNSIGNED NOT NULL,
            ma_nguoi_dung BIGINT UNSIGNED NOT NULL,
            ngay_phan_cong TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (ma_hoc_phan, ma_nguoi_dung),
            KEY idx_phan_cong_giang_vien (ma_nguoi_dung),
            CONSTRAINT fk_phan_cong_hoc_phan FOREIGN KEY (ma_hoc_phan)
              REFERENCES hoc_phan(ma_hoc_phan) ON UPDATE CASCADE ON DELETE CASCADE,
            CONSTRAINT fk_phan_cong_giang_vien FOREIGN KEY (ma_nguoi_dung)
              REFERENCES nguoi_dung(ma_nguoi_dung) ON UPDATE CASCADE ON DELETE CASCADE
        ) ENGINE=InnoDB`,
    );
    const [r] = await db.query(
        `INSERT IGNORE INTO phan_cong_giang_day (ma_hoc_phan, ma_nguoi_dung)
         SELECT hp.ma_hoc_phan, hp.nguoi_tao
           FROM hoc_phan hp
           JOIN nguoi_dung nd ON nd.ma_nguoi_dung = hp.nguoi_tao AND nd.vai_tro = 'GIANG_VIEN'`,
    );
    console.log(
        `[phan-cong] Đã tạo bảng phan_cong_giang_day; chuyển ${r.affectedRows} học phần đang có giảng viên phụ trách sang phân công.`,
    );
}

module.exports = {
    ROLES,
    ROLE_LABEL,
    hashPassword,
    verifyPassword,
    passwordProblem,
    generatePassword,
    setSessionCookie,
    clearSessionCookie,
    publicUser,
    loadUser,
    requireApi,
    guardPages,
    homeOf,
    loginBlocked,
    loginFailed,
    loginSucceeded,
    ensureAuthSchema,
};
