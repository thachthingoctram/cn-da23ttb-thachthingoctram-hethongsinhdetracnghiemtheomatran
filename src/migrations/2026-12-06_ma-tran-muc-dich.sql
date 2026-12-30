-- Ma trận của khoa dùng cho đề thi (THI, mặc định) hay bài kiểm tra (KIEM_TRA)
-- (server cũng tự thêm cột này khi khởi động nếu CSDL chưa có)
ALTER TABLE ma_tran_de ADD COLUMN muc_dich VARCHAR(20) NOT NULL DEFAULT 'THI' AFTER nguon;
UPDATE ma_tran_de SET muc_dich = 'KIEM_TRA' WHERE nguon = 'TU_DONG';
