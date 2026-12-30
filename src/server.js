require("dotenv").config();
const express = require("express");
const path = require("path");
const auth = require("./middleware/auth");
const authRoutes = require("./routes/auth");
const adminRoutes = require("./routes/admin");
const dashboardRoutes = require("./routes/dashboard");
const questionsRoutes = require("./routes/questions");
const donViRoutes = require("./routes/donvi");
const hocPhanRoutes = require("./routes/hocphan");
const maTranRoutes = require("./routes/matrande");
const sinhDeRoutes = require("./routes/sinhde");
const deThiRoutes = require("./routes/dethi");
const adminHocPhanRoutes = require("./routes/admin-hocphan");
const adminMaTranRoutes = require("./routes/admin-matran");
const app = express();

app.set("trust proxy", 1);
app.use(express.json({ limit: "5mb" }));

// Đọc phiên đăng nhập cho mọi request
app.use(auth.loadUser);

// Trang HTML: chưa đăng nhập -> /login.html, sai vai trò -> trang chủ của vai trò
app.use(auth.guardPages);
app.use(express.static(path.join(__dirname, "public")));

// API công khai
app.get("/api/health", (req, res) =>
    res.json({ success: true, message: "QuizMatrix API đang hoạt động" }),
);
app.use("/api/auth", authRoutes);

// API quản trị: chỉ ADMIN
const adminOnly = auth.requireApi(auth.ROLES.ADMIN);
app.use("/api/admin/hocphan", adminOnly, adminHocPhanRoutes); // học phần + phân công giảng viên
app.use("/api/admin/matran", adminOnly, adminMaTranRoutes); // import ma trận đề
// Ngân hàng câu hỏi: quản trị viên import / thêm / sửa cho mọi học phần (dùng chung router với giảng viên)
app.use("/api/admin/cauhoi", adminOnly, questionsRoutes);
app.use("/api/admin", adminOnly, adminRoutes);

// Danh mục đơn vị: quản trị viên quản lý
app.use("/api/donvi", auth.requireApi(auth.ROLES.ADMIN), donViRoutes);

// API nghiệp vụ: chỉ giảng viên
const lecturer = auth.requireApi(auth.ROLES.GIANG_VIEN);
// Học phần, chương, CĐR và ma trận do quản trị viên quản lý: giảng viên chỉ được xem
const readOnly = (what) => (req, res, next) =>
    req.method === "GET"
        ? next()
        : res.status(403).json({
              success: false,
              message: `${what} do quản trị viên quản lý; giảng viên chỉ được xem.`,
          });
app.use("/api/dashboard", lecturer, dashboardRoutes);
// Ngân hàng câu hỏi do quản trị viên import và quản lý: giảng viên chỉ xem, lọc
app.use("/api/questions", lecturer, readOnly("Ngân hàng câu hỏi"), questionsRoutes);
app.use("/api/hocphan", lecturer, readOnly("Học phần, chương và chuẩn đầu ra"), hocPhanRoutes);
app.use("/api/matrande", lecturer, readOnly("Ma trận đề"), maTranRoutes);
app.use("/api/sinhde", lecturer, sinhDeRoutes);
app.use("/api/dethi", lecturer, deThiRoutes);

app.use("/api", (req, res) =>
    res.status(404).json({ success: false, message: "Không tìm thấy API." }),
);
app.get("*", (req, res) =>
    res.sendFile(path.join(__dirname, "public", "index.html")),
);

const PORT = process.env.PORT || 3000;
auth.ensureAuthSchema()
    .catch((err) =>
        console.error(
            "[auth] Không cập nhật được bảng nguoi_dung (kiểm tra kết nối MySQL):",
            err.message,
        ),
    )
    .finally(() =>
        app.listen(PORT, () =>
            console.log(`QuizMatrix đang chạy tại http://localhost:${PORT}`),
        ),
    );
