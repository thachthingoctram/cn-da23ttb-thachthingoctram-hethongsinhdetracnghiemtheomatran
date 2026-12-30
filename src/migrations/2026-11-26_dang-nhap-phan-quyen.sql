-- Cập nhật CSDL đang có cho chức năng đăng nhập / phân quyền.
-- KHÔNG bắt buộc chạy tay: server tự thêm các cột này khi khởi động (middleware/auth.js).
-- Dùng file này nếu muốn tự cập nhật bằng MySQL Workbench.
USE quan_ly_ngan_hang_cau_hoi;

ALTER TABLE nguoi_dung
  ADD COLUMN ma_don_vi BIGINT UNSIGNED NULL AFTER vai_tro,
  ADD COLUMN doi_mat_khau TINYINT(1) NOT NULL DEFAULT 0 AFTER trang_thai,
  ADD COLUMN lan_dang_nhap_cuoi DATETIME NULL AFTER doi_mat_khau,
  ADD COLUMN nguoi_cap_tai_khoan BIGINT UNSIGNED NULL AFTER lan_dang_nhap_cuoi;

ALTER TABLE nguoi_dung
  ADD CONSTRAINT fk_nguoi_dung_don_vi FOREIGN KEY (ma_don_vi)
    REFERENCES don_vi(ma_don_vi) ON UPDATE CASCADE ON DELETE SET NULL;

-- Tài khoản mẫu có mật khẩu TEMP_HASH_... sẽ được server đặt mật khẩu ban đầu
-- (Admin@123 / Giangvien@123) và bắt đổi ở lần đăng nhập đầu tiên.
