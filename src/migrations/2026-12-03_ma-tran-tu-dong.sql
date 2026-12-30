-- Sinh đề nhanh: ma trận tự lập từ ngân hàng câu hỏi; lưu đề = duyệt và cố định.
-- KHÔNG bắt buộc chạy tay: server tự làm khi khởi động (middleware/auth.js -> ensureMatrixSchema).
USE quan_ly_ngan_hang_cau_hoi;

ALTER TABLE ma_tran_de
  ADD COLUMN nguon VARCHAR(20) NOT NULL DEFAULT 'IMPORT' AFTER trang_thai;

UPDATE de_thi
   SET trang_thai = 'DA_DUYET', thoi_diem_duyet = COALESCE(thoi_diem_duyet, thoi_diem_sinh_de, NOW())
 WHERE trang_thai = 'DA_SINH';
