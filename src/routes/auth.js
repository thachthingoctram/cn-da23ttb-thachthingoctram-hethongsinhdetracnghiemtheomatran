/* routes/auth.js — Đăng nhập / đăng xuất / đổi mật khẩu
   POST /api/auth/login            body: { username, password, remember }
   POST /api/auth/logout
   GET  /api/auth/me               -> { success, user }
   POST /api/auth/change-password  body: { currentPassword, newPassword }
*/
const express = require("express");
const router = express.Router();
const db = require("../db");
const auth = require("../middleware/auth");

const text = (v) => String(v ?? "").trim();

router.post("/login", async (req, res) => {
    const username = text(req.body?.username).toLowerCase();
    const password = String(req.body?.password ?? "");
    const remember = req.body?.remember === true;
    if (!username || !password) {
        return res.status(400).json({
            success: false,
            message: "Vui lòng nhập tên đăng nhập và mật khẩu.",
        });
    }

    const key = `${username}|${req.ip}`;
    const wait = auth.loginBlocked(key);
    if (wait) {
        return res.status(429).json({
            success: false,
            message: `Bạn nhập sai quá nhiều lần. Thử lại sau ${wait} phút.`,
        });
    }

    try {
        const [rows] = await db.query(
            `SELECT nd.*, dv.ten_don_vi
               FROM nguoi_dung nd
               LEFT JOIN don_vi dv ON dv.ma_don_vi = nd.ma_don_vi
              WHERE LOWER(nd.ten_dang_nhap) = ? OR LOWER(nd.email) = ?
              LIMIT 1`,
            [username, username],
        );
        const user = rows[0];
        if (!user || !auth.verifyPassword(password, user.mat_khau_bam)) {
            auth.loginFailed(key);
            return res.status(401).json({
                success: false,
                message: "Tên đăng nhập hoặc mật khẩu không đúng.",
            });
        }
        if (user.trang_thai !== "HOAT_DONG") {
            return res.status(403).json({
                success: false,
                message:
                    user.trang_thai === "BI_KHOA"
                        ? "Tài khoản đã bị khoá. Vui lòng liên hệ quản trị viên."
                        : "Tài khoản đang ngừng hoạt động. Vui lòng liên hệ quản trị viên.",
            });
        }

        auth.loginSucceeded(key);
        await db.query(
            "UPDATE nguoi_dung SET lan_dang_nhap_cuoi = NOW(), ngay_cap_nhat = ngay_cap_nhat WHERE ma_nguoi_dung = ?",
            [user.ma_nguoi_dung],
        );
        auth.setSessionCookie(req, res, user, remember);
        const publicUser = auth.publicUser(user);
        res.json({
            success: true,
            message: `Xin chào ${user.ho_ten}!`,
            user: publicUser,
            redirect: publicUser.doi_mat_khau
                ? "/doi-mat-khau.html?first=1"
                : auth.homeOf(publicUser),
        });
    } catch (err) {
        console.error("POST /api/auth/login:", err);
        res.status(500).json({
            success: false,
            message: "Không đăng nhập được. Vui lòng thử lại.",
        });
    }
});

router.post("/logout", (req, res) => {
    auth.clearSessionCookie(res);
    res.json({ success: true, message: "Đã đăng xuất." });
});

router.get("/me", (req, res) => {
    const user = req.session?.user;
    if (!user) {
        return res.status(401).json({
            success: false,
            code: "UNAUTHENTICATED",
            message: "Chưa đăng nhập.",
        });
    }
    res.json({ success: true, user, home: auth.homeOf(user) });
});

router.post("/change-password", async (req, res) => {
    const user = req.session?.user;
    if (!user) {
        return res.status(401).json({
            success: false,
            code: "UNAUTHENTICATED",
            message: "Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.",
        });
    }
    const current = String(req.body?.currentPassword ?? "");
    const next = String(req.body?.newPassword ?? "");
    const problem = auth.passwordProblem(next);
    if (problem) return res.status(400).json({ success: false, message: problem });
    if (current === next) {
        return res.status(400).json({
            success: false,
            message: "Mật khẩu mới phải khác mật khẩu hiện tại.",
        });
    }
    try {
        const [rows] = await db.query(
            "SELECT * FROM nguoi_dung WHERE ma_nguoi_dung = ?",
            [user.ma_nguoi_dung],
        );
        const row = rows[0];
        if (!row || !auth.verifyPassword(current, row.mat_khau_bam)) {
            return res.status(400).json({
                success: false,
                message: "Mật khẩu hiện tại không đúng.",
            });
        }
        const hash = auth.hashPassword(next);
        await db.query(
            "UPDATE nguoi_dung SET mat_khau_bam = ?, doi_mat_khau = 0 WHERE ma_nguoi_dung = ?",
            [hash, user.ma_nguoi_dung],
        );
        // Cấp lại phiên mới (phiên cũ hết hiệu lực vì mật khẩu đã đổi)
        auth.setSessionCookie(req, res, { ...row, mat_khau_bam: hash }, false);
        res.json({
            success: true,
            message: "Đổi mật khẩu thành công.",
            redirect: auth.homeOf(user),
        });
    } catch (err) {
        console.error("POST /api/auth/change-password:", err);
        res.status(500).json({
            success: false,
            message: "Không đổi được mật khẩu.",
        });
    }
});

module.exports = router;
