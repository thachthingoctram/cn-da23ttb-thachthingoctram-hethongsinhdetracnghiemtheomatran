-- Học phần thuộc về giảng viên phụ trách.
-- KHÔNG bắt buộc chạy tay: server tự làm khi khởi động (middleware/auth.js -> ensureOwnershipSchema).
USE quan_ly_ngan_hang_cau_hoi;

ALTER TABLE hoc_phan
  ADD COLUMN nguoi_tao BIGINT UNSIGNED NULL AFTER ma_don_vi,
  ADD CONSTRAINT fk_hoc_phan_nguoi_tao FOREIGN KEY (nguoi_tao)
    REFERENCES nguoi_dung(ma_nguoi_dung) ON UPDATE CASCADE ON DELETE SET NULL;

-- Học phần cũ (dữ liệu mẫu) giao cho tài khoản giảng viên đầu tiên
UPDATE hoc_phan
   SET nguoi_tao = (SELECT ma_nguoi_dung FROM nguoi_dung WHERE vai_tro = 'GIANG_VIEN' ORDER BY ma_nguoi_dung LIMIT 1)
 WHERE nguoi_tao IS NULL;

-- Mã học phần duy nhất theo từng giảng viên (hai giảng viên dạy cùng môn vẫn dùng được cùng mã)
ALTER TABLE hoc_phan ADD UNIQUE KEY uq_hoc_phan_nguoi_tao_code (nguoi_tao, ma_hoc_phan_code);
ALTER TABLE hoc_phan DROP INDEX ma_hoc_phan_code;

-- Mã câu hỏi duy nhất trong từng học phần
ALTER TABLE cau_hoi ADD UNIQUE KEY uq_cau_hoi_hoc_phan_code (ma_hoc_phan, ma_cau_hoi_code);
ALTER TABLE cau_hoi DROP INDEX ma_cau_hoi_code;
