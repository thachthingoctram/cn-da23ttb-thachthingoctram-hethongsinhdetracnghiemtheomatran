-- Đổi mã chuẩn đầu ra sang dạng chữ cái theo mẫu của khoa: A, B, C, … (sau Z là AA, AB, …)
-- KHÔNG CẦN CHẠY TAY: server tự đổi khi khởi động (middleware/auth.js → ensureOutcomeLetterCodes).
-- File này chỉ dùng khi muốn tự chạy trên MySQL.
-- Chỉ đổi các học phần còn mã CĐR kiểu cũ (VD: CTDL_CDR01). Thứ tự theo thu_tu_hien_thi.
-- Câu hỏi, ma trận, liên kết chương – CĐR dùng khoá số nên không bị ảnh hưởng;
-- đề đã duyệt giữ nguyên mã cũ trong bản chụp (ban_chup_noi_dung).
-- Cần MySQL 8+. Nên sao lưu CSDL trước khi chạy.

DROP TEMPORARY TABLE IF EXISTS tmp_ma_cdr;
CREATE TEMPORARY TABLE tmp_ma_cdr AS
SELECT x.ma_chuan_dau_ra,
       CASE WHEN x.rn <= 26 THEN CHAR(64 + x.rn)
            ELSE CONCAT(CHAR(64 + FLOOR((x.rn - 1) / 26)), CHAR(65 + MOD(x.rn - 1, 26))) END AS ma_moi
  FROM (
        SELECT c.ma_chuan_dau_ra,
               ROW_NUMBER() OVER (PARTITION BY c.ma_hoc_phan ORDER BY c.thu_tu_hien_thi, c.ma_chuan_dau_ra) AS rn
          FROM chuan_dau_ra c
         WHERE c.ma_hoc_phan IN (
               SELECT ma_hoc_phan FROM chuan_dau_ra
                WHERE ma_chuan_code NOT REGEXP '^[A-Z]{1,2}$'
         )
       ) x
 WHERE x.rn <= 702;

START TRANSACTION;
-- Bước 1: đặt mã tạm để không đụng ràng buộc UNIQUE (ma_hoc_phan, ma_chuan_code)
UPDATE chuan_dau_ra c JOIN tmp_ma_cdr t ON t.ma_chuan_dau_ra = c.ma_chuan_dau_ra
   SET c.ma_chuan_code = CONCAT('~TMP', c.ma_chuan_dau_ra);
-- Bước 2: mã chữ cái
UPDATE chuan_dau_ra c JOIN tmp_ma_cdr t ON t.ma_chuan_dau_ra = c.ma_chuan_dau_ra
   SET c.ma_chuan_code = t.ma_moi;
COMMIT;

DROP TEMPORARY TABLE IF EXISTS tmp_ma_cdr;
