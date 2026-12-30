-- Tên đề thi / bài kiểm tra do giảng viên đặt khi duyệt và lưu đề
-- (server cũng tự thêm cột này khi khởi động nếu CSDL chưa có)
ALTER TABLE de_thi ADD COLUMN ten_de_thi VARCHAR(255) NULL AFTER ma_phien_ban;
