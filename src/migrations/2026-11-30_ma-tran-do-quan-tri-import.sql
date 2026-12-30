-- Ma trận đề do quản trị viên import, giảng viên chỉ xem và sinh đề.
-- KHÔNG bắt buộc chạy tay: server tự thêm cột khi khởi động (middleware/auth.js -> ensureMatrixSchema).
USE quan_ly_ngan_hang_cau_hoi;

ALTER TABLE ma_tran_de
  ADD COLUMN nganh_ma_lop VARCHAR(255) NULL AFTER tong_so_cau_muc_tieu;
