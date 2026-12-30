-- EXAMGEN: SEED DU LIEU MAU CHO 11 BANG
-- MySQL 8.0+ | UTF-8 | Co the chay lai, khong xoa du lieu cu.
SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
USE quan_ly_ngan_hang_cau_hoi;
START TRANSACTION;

-- 1. NGUOI_DUNG
INSERT INTO nguoi_dung(email,ten_dang_nhap,mat_khau_bam,ho_ten,vai_tro,trang_thai) VALUES
('admin@examgen.vn','admin','TEMP_HASH_ADMIN','Quản trị viên','ADMIN','HOAT_DONG'),
('giangvien@examgen.vn','giangvien','TEMP_HASH_GV','Nguyễn Văn An','GIANG_VIEN','HOAT_DONG')
ON DUPLICATE KEY UPDATE ho_ten=VALUES(ho_ten),vai_tro=VALUES(vai_tro),trang_thai=VALUES(trang_thai);
SET @gv=(SELECT ma_nguoi_dung FROM nguoi_dung WHERE email='giangvien@examgen.vn' LIMIT 1);

-- 2. DON_VI
-- Them khoa neu chua ton tai
INSERT INTO don_vi(
    ten_don_vi,
    loai_don_vi,
    ma_don_vi_cap_tren,
    trang_thai
)
SELECT
    'Khoa Công nghệ thông tin',
    'KHOA',
    NULL,
    'HOAT_DONG'
WHERE NOT EXISTS (
    SELECT 1
    FROM don_vi
    WHERE ten_don_vi = 'Khoa Công nghệ thông tin'
      AND ma_don_vi_cap_tren IS NULL
);

SET @khoa = (
    SELECT ma_don_vi
    FROM don_vi
    WHERE ten_don_vi = 'Khoa Công nghệ thông tin'
      AND ma_don_vi_cap_tren IS NULL
    ORDER BY ma_don_vi
    LIMIT 1
);

-- Cap nhat bo mon neu da ton tai nhung chua co khoa cap tren
UPDATE don_vi
SET ma_don_vi_cap_tren = @khoa
WHERE ten_don_vi = 'Bộ môn Công nghệ phần mềm'
  AND ma_don_vi_cap_tren IS NULL;

-- Them bo mon neu chua ton tai
INSERT INTO don_vi(
    ten_don_vi,
    loai_don_vi,
    ma_don_vi_cap_tren,
    trang_thai
)
SELECT
    'Bộ môn Công nghệ phần mềm',
    'BO_MON',
    @khoa,
    'HOAT_DONG'
WHERE @khoa IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM don_vi
      WHERE ten_don_vi = 'Bộ môn Công nghệ phần mềm'
        AND ma_don_vi_cap_tren = @khoa
  );

-- 3. HOC_PHAN
INSERT INTO hoc_phan(ma_don_vi,ma_hoc_phan_code,ten_hoc_phan,mo_ta,trang_thai) VALUES
(@khoa,'CTDL','Cấu trúc dữ liệu và giải thuật','Cấu trúc dữ liệu và các thuật toán cơ bản.','HOAT_DONG'),
(@khoa,'CSDL','Cơ sở dữ liệu','Mô hình dữ liệu và hệ quản trị cơ sở dữ liệu.','HOAT_DONG'),
(@khoa,'LTW','Lập trình Web','Kiến thức nền tảng phát triển Web.','HOAT_DONG')
ON DUPLICATE KEY UPDATE ma_don_vi=VALUES(ma_don_vi),ten_hoc_phan=VALUES(ten_hoc_phan),mo_ta=VALUES(mo_ta),trang_thai=VALUES(trang_thai);
SET @ctdl=(SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan_code='CTDL' LIMIT 1);
SET @csdl=(SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan_code='CSDL' LIMIT 1);
SET @ltw=(SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan_code='LTW' LIMIT 1);

-- 4. CHUONG_KIEN_THUC
INSERT INTO chuong_kien_thuc(ma_hoc_phan,ma_chuong_cha,ma_chuong_code,ten_chuong,mo_ta,thu_tu_hien_thi,trang_thai) VALUES
(@ctdl,NULL,'CTDL_CH01','Tổng quan về cấu trúc dữ liệu','Khái niệm và phân loại cấu trúc dữ liệu.',1,'HOAT_DONG'),
(@ctdl,NULL,'CTDL_CH02','Danh sách liên kết','Cấu trúc và thao tác danh sách liên kết.',2,'HOAT_DONG'),
(@ctdl,NULL,'CTDL_CH03','Cây và đồ thị','Khái niệm và thuật toán trên cây, đồ thị.',3,'HOAT_DONG'),
(@csdl,NULL,'CSDL_CH01','Tổng quan về cơ sở dữ liệu','Cơ sở dữ liệu và hệ quản trị cơ sở dữ liệu.',1,'HOAT_DONG'),
(@csdl,NULL,'CSDL_CH02','Mô hình thực thể liên kết','Thực thể, thuộc tính và mối quan hệ.',2,'HOAT_DONG'),
(@ltw,NULL,'LTW_CH01','Tổng quan về Web','Kiến trúc và nguyên lý hoạt động của Web.',1,'HOAT_DONG'),
(@ltw,NULL,'LTW_CH02','HTML và CSS','Cấu trúc HTML và trình bày bằng CSS.',2,'HOAT_DONG')
ON DUPLICATE KEY UPDATE ten_chuong=VALUES(ten_chuong),mo_ta=VALUES(mo_ta),thu_tu_hien_thi=VALUES(thu_tu_hien_thi),trang_thai=VALUES(trang_thai);

-- 5. CHUAN_DAU_RA
INSERT INTO chuan_dau_ra(ma_hoc_phan,ma_chuan_code,noi_dung_chuan_dau_ra,thu_tu_hien_thi,trang_thai) VALUES
(@ctdl,'A','Hiểu được các khái niệm cơ bản về cấu trúc dữ liệu và thuật toán.',1,'HOAT_DONG'),
(@ctdl,'B','Vận dụng được cấu trúc dữ liệu tuyến tính như mảng và danh sách liên kết.',2,'HOAT_DONG'),
(@ctdl,'C','Phân tích và vận dụng được cấu trúc cây, đồ thị để giải quyết bài toán.',3,'HOAT_DONG'),
(@csdl,'A','Trình bày được khái niệm cơ sở dữ liệu và hệ quản trị cơ sở dữ liệu.',1,'HOAT_DONG'),
(@csdl,'B','Phân tích và thiết kế được mô hình dữ liệu thực thể liên kết.',2,'HOAT_DONG'),
(@ltw,'A','Hiểu được kiến trúc, nguyên lý hoạt động và thành phần cơ bản của Web.',1,'HOAT_DONG'),
(@ltw,'B','Sử dụng HTML và CSS để xây dựng, trình bày giao diện trang Web.',2,'HOAT_DONG')
ON DUPLICATE KEY UPDATE noi_dung_chuan_dau_ra=VALUES(noi_dung_chuan_dau_ra),thu_tu_hien_thi=VALUES(thu_tu_hien_thi),trang_thai=VALUES(trang_thai);

-- 6. CHUONG_CHUAN_DAU_RA
INSERT INTO chuong_chuan_dau_ra(ma_hoc_phan,ma_chuong,ma_chuan_dau_ra,ghi_chu)
SELECT h.ma_hoc_phan,c.ma_chuong,d.ma_chuan_dau_ra,'Liên kết chương với chuẩn đầu ra'
FROM (
 SELECT @ctdl AS hp,'CTDL_CH01' AS cc,'A' AS dc UNION ALL
 SELECT @ctdl,'CTDL_CH02','B' UNION ALL SELECT @ctdl,'CTDL_CH03','C' UNION ALL
 SELECT @csdl,'CSDL_CH01','A' UNION ALL SELECT @csdl,'CSDL_CH02','B' UNION ALL
 SELECT @ltw,'LTW_CH01','A' UNION ALL SELECT @ltw,'LTW_CH02','B'
) x JOIN hoc_phan h ON h.ma_hoc_phan=x.hp
JOIN chuong_kien_thuc c ON c.ma_hoc_phan=x.hp AND c.ma_chuong_code=x.cc
JOIN chuan_dau_ra d ON d.ma_hoc_phan=x.hp AND d.ma_chuan_code=x.dc
WHERE NOT EXISTS(SELECT 1 FROM chuong_chuan_dau_ra z WHERE z.ma_chuong=c.ma_chuong AND z.ma_chuan_dau_ra=d.ma_chuan_dau_ra);

-- Bien ma lien ket theo ma chuong
SET @l_ct1=(SELECT l.ma_lien_ket FROM chuong_chuan_dau_ra l JOIN chuong_kien_thuc c ON c.ma_chuong=l.ma_chuong WHERE c.ma_hoc_phan=@ctdl AND c.ma_chuong_code='CTDL_CH01' LIMIT 1);
SET @l_ct2=(SELECT l.ma_lien_ket FROM chuong_chuan_dau_ra l JOIN chuong_kien_thuc c ON c.ma_chuong=l.ma_chuong WHERE c.ma_hoc_phan=@ctdl AND c.ma_chuong_code='CTDL_CH02' LIMIT 1);
SET @l_ct3=(SELECT l.ma_lien_ket FROM chuong_chuan_dau_ra l JOIN chuong_kien_thuc c ON c.ma_chuong=l.ma_chuong WHERE c.ma_hoc_phan=@ctdl AND c.ma_chuong_code='CTDL_CH03' LIMIT 1);
SET @l_cs1=(SELECT l.ma_lien_ket FROM chuong_chuan_dau_ra l JOIN chuong_kien_thuc c ON c.ma_chuong=l.ma_chuong WHERE c.ma_hoc_phan=@csdl AND c.ma_chuong_code='CSDL_CH01' LIMIT 1);
SET @l_cs2=(SELECT l.ma_lien_ket FROM chuong_chuan_dau_ra l JOIN chuong_kien_thuc c ON c.ma_chuong=l.ma_chuong WHERE c.ma_hoc_phan=@csdl AND c.ma_chuong_code='CSDL_CH02' LIMIT 1);
SET @l_lt1=(SELECT l.ma_lien_ket FROM chuong_chuan_dau_ra l JOIN chuong_kien_thuc c ON c.ma_chuong=l.ma_chuong WHERE c.ma_hoc_phan=@ltw AND c.ma_chuong_code='LTW_CH01' LIMIT 1);
SET @l_lt2=(SELECT l.ma_lien_ket FROM chuong_chuan_dau_ra l JOIN chuong_kien_thuc c ON c.ma_chuong=l.ma_chuong WHERE c.ma_hoc_phan=@ltw AND c.ma_chuong_code='LTW_CH02' LIMIT 1);

-- 7. CAU_HOI: 21 cau trac nghiem, moi hoc phan 7 cau.
-- Cau tra loi dung duoc luu trong JSON: {"dap_an":"A"}.
INSERT INTO cau_hoi(ma_cau_hoi_code,ma_hoc_phan,ma_lien_ket_chuong_cdr,dang_cau_hoi,muc_do_kho,noi_dung_cau_hoi,cac_lua_chon,dap_an,giai_thich,trang_thai,nguoi_tao) VALUES
('CTDL_Q01',@ctdl,@l_ct1,'NHIEU_LUA_CHON','DE','Cấu trúc dữ liệu là gì?',JSON_OBJECT('A','Cách tổ chức và lưu trữ dữ liệu','B','Ngôn ngữ lập trình','C','Hệ điều hành','D','Thiết bị phần cứng'),JSON_OBJECT('dap_an','A'),'Cấu trúc dữ liệu quy định cách tổ chức và lưu trữ dữ liệu.','HOAT_DONG',@gv),
('CTDL_Q02',@ctdl,@l_ct1,'NHIEU_LUA_CHON','DE','Đâu là cấu trúc dữ liệu tuyến tính?',JSON_OBJECT('A','Cây nhị phân','B','Đồ thị','C','Mảng','D','Cây AVL'),JSON_OBJECT('dap_an','C'),'Mảng lưu các phần tử theo một dãy tuyến tính.','HOAT_DONG',@gv),
('CTDL_Q03',@ctdl,@l_ct2,'NHIEU_LUA_CHON','TRUNG_BINH','Nút trong danh sách liên kết đơn thường chứa gì?',JSON_OBJECT('A','Chỉ dữ liệu','B','Dữ liệu và con trỏ kế tiếp','C','Hai con trỏ trước sau','D','Ma trận'),JSON_OBJECT('dap_an','B'),'Nút danh sách liên kết đơn gồm dữ liệu và liên kết đến nút sau.','HOAT_DONG',@gv),
('CTDL_Q04',@ctdl,@l_ct2,'NHIEU_LUA_CHON','TRUNG_BINH','Thao tác chèn giữa danh sách liên kết có thể thực hiện bằng cách nào?',JSON_OBJECT('A','Sắp xếp lại toàn bộ','B','Tạo ma trận','C','Cập nhật liên kết các nút','D','Xóa danh sách'),JSON_OBJECT('dap_an','C'),'Chèn nút thường cần cập nhật các liên kết liên quan.','HOAT_DONG',@gv),
('CTDL_Q05',@ctdl,@l_ct3,'NHIEU_LUA_CHON','TRUNG_BINH','Một nút trong cây nhị phân có tối đa bao nhiêu nút con?',JSON_OBJECT('A','1','B','2','C','3','D','Không giới hạn'),JSON_OBJECT('dap_an','B'),'Cây nhị phân cho phép tối đa hai nút con trên mỗi nút.','HOAT_DONG',@gv),
('CTDL_Q06',@ctdl,@l_ct3,'NHIEU_LUA_CHON','KHO','DFS thường sử dụng cấu trúc nào để quản lý các đỉnh chờ?',JSON_OBJECT('A','Hàng đợi ưu tiên','B','Ngăn xếp hoặc đệ quy','C','Bảng băm','D','Mảng hai chiều'),JSON_OBJECT('dap_an','B'),'DFS có thể triển khai bằng ngăn xếp hoặc lời gọi đệ quy.','HOAT_DONG',@gv),
('CTDL_Q07',@ctdl,@l_ct3,'NHIEU_LUA_CHON','KHO','Độ phức tạp tìm kiếm nhị phân trên mảng đã sắp xếp là gì?',JSON_OBJECT('A','O(1)','B','O(n)','C','O(log n)','D','O(n log n)'),JSON_OBJECT('dap_an','C'),'Mỗi bước tìm kiếm nhị phân loại bỏ một nửa phạm vi tìm kiếm.','HOAT_DONG',@gv),
('CSDL_Q01',@csdl,@l_cs1,'NHIEU_LUA_CHON','DE','Cơ sở dữ liệu là gì?',JSON_OBJECT('A','Tập hợp dữ liệu có tổ chức','B','Thiết bị mạng','C','Ngôn ngữ đánh dấu','D','Trình duyệt'),JSON_OBJECT('dap_an','A'),'Cơ sở dữ liệu lưu trữ tập hợp dữ liệu có liên quan.','HOAT_DONG',@gv),
('CSDL_Q02',@csdl,@l_cs1,'NHIEU_LUA_CHON','DE','Phần mềm nào là hệ quản trị cơ sở dữ liệu?',JSON_OBJECT('A','Photoshop','B','MySQL','C','PowerPoint','D','Chrome'),JSON_OBJECT('dap_an','B'),'MySQL là hệ quản trị cơ sở dữ liệu quan hệ.','HOAT_DONG',@gv),
('CSDL_Q03',@csdl,@l_cs1,'NHIEU_LUA_CHON','TRUNG_BINH','Khóa chính có mục đích gì?',JSON_OBJECT('A','Cho phép trùng lặp','B','Định danh duy nhất bản ghi','C','Lưu hình ảnh','D','Mã hóa bảng'),JSON_OBJECT('dap_an','B'),'Khóa chính xác định duy nhất mỗi bản ghi.','HOAT_DONG',@gv),
('CSDL_Q04',@csdl,@l_cs1,'NHIEU_LUA_CHON','KHO','Khóa ngoại dùng để làm gì?',JSON_OBJECT('A','Liên kết giữa các bảng','B','Sắp xếp tự động','C','Nén dữ liệu','D','Xóa khóa chính'),JSON_OBJECT('dap_an','A'),'Khóa ngoại tham chiếu khóa ở bảng khác.','HOAT_DONG',@gv),
('CSDL_Q05',@csdl,@l_cs2,'NHIEU_LUA_CHON','DE','Trong ERD, hình chữ nhật thường biểu diễn gì?',JSON_OBJECT('A','Mối quan hệ','B','Thực thể','C','Thuộc tính','D','Khóa ngoại'),JSON_OBJECT('dap_an','B'),'Theo ký pháp ER truyền thống, hình chữ nhật biểu diễn thực thể.','HOAT_DONG',@gv),
('CSDL_Q06',@csdl,@l_cs2,'NHIEU_LUA_CHON','TRUNG_BINH','Quan hệ một-nhiều thường triển khai khóa ngoại ở đâu?',JSON_OBJECT('A','Bảng phía một','B','Bảng phía nhiều','C','Không cần bảng','D','Một bảng mới luôn luôn'),JSON_OBJECT('dap_an','B'),'Khóa ngoại thường đặt ở phía nhiều để tham chiếu phía một.','HOAT_DONG',@gv),
('CSDL_Q07',@csdl,@l_cs2,'NHIEU_LUA_CHON','KHO','Mục tiêu chính của chuẩn hóa dữ liệu là gì?',JSON_OBJECT('A','Tăng dư thừa','B','Giảm dư thừa và bất thường','C','Xóa mọi khóa','D','Chuyển dữ liệu thành ảnh'),JSON_OBJECT('dap_an','B'),'Chuẩn hóa giảm dư thừa và bất thường khi thêm, sửa, xóa.','HOAT_DONG',@gv),
('LTW_Q01',@ltw,@l_lt1,'NHIEU_LUA_CHON','DE','HTML chủ yếu dùng để làm gì?',JSON_OBJECT('A','Định nghĩa cấu trúc nội dung Web','B','Quản lý hệ điều hành','C','Thiết kế CSDL','D','Mã hóa mạng'),JSON_OBJECT('dap_an','A'),'HTML mô tả cấu trúc và nội dung trang Web.','HOAT_DONG',@gv),
('LTW_Q02',@ltw,@l_lt1,'NHIEU_LUA_CHON','DE','HTTP là viết tắt của cụm từ nào?',JSON_OBJECT('A','HyperText Transfer Protocol','B','HighText Technical Program','C','Home Tool Transfer Process','D','Hyperlink Text Translation'),JSON_OBJECT('dap_an','A'),'HTTP là giao thức truyền tải siêu văn bản.','HOAT_DONG',@gv),
('LTW_Q03',@ltw,@l_lt1,'NHIEU_LUA_CHON','TRUNG_BINH','Trong mô hình client-server, trình duyệt thường là gì?',JSON_OBJECT('A','Máy chủ dữ liệu','B','Máy khách gửi yêu cầu','C','Bộ định tuyến','D','Hệ điều hành'),JSON_OBJECT('dap_an','B'),'Trình duyệt gửi yêu cầu đến máy chủ và hiển thị phản hồi.','HOAT_DONG',@gv),
('LTW_Q04',@ltw,@l_lt1,'NHIEU_LUA_CHON','KHO','Mã trạng thái HTTP 404 có nghĩa gì?',JSON_OBJECT('A','Thành công','B','Không tìm thấy tài nguyên','C','Lỗi máy chủ','D','Chuyển hướng'),JSON_OBJECT('dap_an','B'),'HTTP 404 biểu thị không tìm thấy tài nguyên được yêu cầu.','HOAT_DONG',@gv),
('LTW_Q05',@ltw,@l_lt2,'NHIEU_LUA_CHON','DE','Thẻ HTML nào dùng để tạo liên kết?',JSON_OBJECT('A','p','B','a','C','img','D','table'),JSON_OBJECT('dap_an','B'),'Thẻ a tạo siêu liên kết.','HOAT_DONG',@gv),
('LTW_Q06',@ltw,@l_lt2,'NHIEU_LUA_CHON','TRUNG_BINH','Thuộc tính CSS nào thay đổi màu chữ?',JSON_OBJECT('A','background-color','B','font-size','C','color','D','border'),JSON_OBJECT('dap_an','C'),'Thuộc tính color xác định màu văn bản.','HOAT_DONG',@gv),
('LTW_Q07',@ltw,@l_lt2,'NHIEU_LUA_CHON','KHO','Bộ chọn CSS .menu áp dụng cho phần tử nào?',JSON_OBJECT('A','id=menu','B','class=menu','C','mọi thẻ menu','D','phần tử đầu tiên'),JSON_OBJECT('dap_an','B'),'Dấu chấm chọn phần tử theo tên class.','HOAT_DONG',@gv)
ON DUPLICATE KEY UPDATE noi_dung_cau_hoi=VALUES(noi_dung_cau_hoi),cac_lua_chon=VALUES(cac_lua_chon),dap_an=VALUES(dap_an),giai_thich=VALUES(giai_thich),muc_do_kho=VALUES(muc_do_kho),trang_thai=VALUES(trang_thai);

-- 8. MA_TRAN_DE

INSERT INTO ma_tran_de(
    ma_hoc_phan,
    ten_ma_tran,
    thoi_gian_lam_bai_phut,
    tong_so_cau_muc_tieu,
    trang_thai,
    nguoi_tao
)
SELECT
    @ctdl,
    'Ma trận đề thi mẫu - CTDL',
    30,
    7,
    'NHAP',
    @gv
WHERE @ctdl IS NOT NULL
  AND @gv IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM ma_tran_de
      WHERE ma_hoc_phan = @ctdl
        AND ten_ma_tran = 'Ma trận đề thi mẫu - CTDL'
  );

INSERT INTO ma_tran_de(
    ma_hoc_phan,
    ten_ma_tran,
    thoi_gian_lam_bai_phut,
    tong_so_cau_muc_tieu,
    trang_thai,
    nguoi_tao
)
SELECT
    @csdl,
    'Ma trận đề thi mẫu - CSDL',
    30,
    7,
    'NHAP',
    @gv
WHERE @csdl IS NOT NULL
  AND @gv IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM ma_tran_de
      WHERE ma_hoc_phan = @csdl
        AND ten_ma_tran = 'Ma trận đề thi mẫu - CSDL'
  );

INSERT INTO ma_tran_de(
    ma_hoc_phan,
    ten_ma_tran,
    thoi_gian_lam_bai_phut,
    tong_so_cau_muc_tieu,
    trang_thai,
    nguoi_tao
)
SELECT
    @ltw,
    'Ma trận đề thi mẫu - LTW',
    30,
    7,
    'NHAP',
    @gv
WHERE @ltw IS NOT NULL
  AND @gv IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM ma_tran_de
      WHERE ma_hoc_phan = @ltw
        AND ten_ma_tran = 'Ma trận đề thi mẫu - LTW'
  );

-- Lay ma ma tran mau
SET @mt_ct = (
    SELECT ma_ma_tran
    FROM ma_tran_de
    WHERE ma_hoc_phan = @ctdl
      AND ten_ma_tran = 'Ma trận đề thi mẫu - CTDL'
    ORDER BY ma_ma_tran
    LIMIT 1
);

SET @mt_cs = (
    SELECT ma_ma_tran
    FROM ma_tran_de
    WHERE ma_hoc_phan = @csdl
      AND ten_ma_tran = 'Ma trận đề thi mẫu - CSDL'
    ORDER BY ma_ma_tran
    LIMIT 1
);

SET @mt_lt = (
    SELECT ma_ma_tran
    FROM ma_tran_de
    WHERE ma_hoc_phan = @ltw
      AND ten_ma_tran = 'Ma trận đề thi mẫu - LTW'
    ORDER BY ma_ma_tran
    LIMIT 1
);

-- 9. CHI_TIET_MA_TRAN: tong so cau yeu cau cua moi ma tran la 7.
INSERT INTO chi_tiet_ma_tran(ma_ma_tran,ma_hoc_phan,ma_lien_ket_chuong_cdr,dang_cau_hoi,muc_do_kho,so_cau_yeu_cau,thu_tu_hien_thi) VALUES
(@mt_ct,@ctdl,@l_ct1,'NHIEU_LUA_CHON','DE',2,1),(@mt_ct,@ctdl,@l_ct1,'NHIEU_LUA_CHON','TRUNG_BINH',1,2),
(@mt_ct,@ctdl,@l_ct2,'NHIEU_LUA_CHON','TRUNG_BINH',1,3),(@mt_ct,@ctdl,@l_ct2,'NHIEU_LUA_CHON','KHO',1,4),
(@mt_ct,@ctdl,@l_ct3,'NHIEU_LUA_CHON','TRUNG_BINH',1,5),(@mt_ct,@ctdl,@l_ct3,'NHIEU_LUA_CHON','KHO',1,6),
(@mt_cs,@csdl,@l_cs1,'NHIEU_LUA_CHON','DE',2,1),(@mt_cs,@csdl,@l_cs1,'NHIEU_LUA_CHON','TRUNG_BINH',1,2),(@mt_cs,@csdl,@l_cs1,'NHIEU_LUA_CHON','KHO',1,3),
(@mt_cs,@csdl,@l_cs2,'NHIEU_LUA_CHON','DE',1,4),(@mt_cs,@csdl,@l_cs2,'NHIEU_LUA_CHON','TRUNG_BINH',1,5),(@mt_cs,@csdl,@l_cs2,'NHIEU_LUA_CHON','KHO',1,6),
(@mt_lt,@ltw,@l_lt1,'NHIEU_LUA_CHON','DE',2,1),(@mt_lt,@ltw,@l_lt1,'NHIEU_LUA_CHON','TRUNG_BINH',1,2),(@mt_lt,@ltw,@l_lt1,'NHIEU_LUA_CHON','KHO',1,3),
(@mt_lt,@ltw,@l_lt2,'NHIEU_LUA_CHON','DE',1,4),(@mt_lt,@ltw,@l_lt2,'NHIEU_LUA_CHON','TRUNG_BINH',1,5),(@mt_lt,@ltw,@l_lt2,'NHIEU_LUA_CHON','KHO',1,6)
ON DUPLICATE KEY UPDATE so_cau_yeu_cau=VALUES(so_cau_yeu_cau),thu_tu_hien_thi=VALUES(thu_tu_hien_thi);

-- 10. DE_THI

INSERT INTO de_thi(
    ma_ma_tran,
    ma_hoc_phan,
    ma_phien_ban,
    trang_thai,
    nguoi_tao
)
SELECT @mt_ct, @ctdl, 'PHIEN_BAN_01', 'NHAP', @gv
WHERE @mt_ct IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM de_thi
      WHERE ma_ma_tran = @mt_ct
        AND ma_phien_ban = 'PHIEN_BAN_01'
  );

INSERT INTO de_thi(
    ma_ma_tran,
    ma_hoc_phan,
    ma_phien_ban,
    trang_thai,
    nguoi_tao
)
SELECT @mt_cs, @csdl, 'PHIEN_BAN_01', 'NHAP', @gv
WHERE @mt_cs IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM de_thi
      WHERE ma_ma_tran = @mt_cs
        AND ma_phien_ban = 'PHIEN_BAN_01'
  );

INSERT INTO de_thi(
    ma_ma_tran,
    ma_hoc_phan,
    ma_phien_ban,
    trang_thai,
    nguoi_tao
)
SELECT @mt_lt, @ltw, 'PHIEN_BAN_01', 'NHAP', @gv
WHERE @mt_lt IS NOT NULL
  AND NOT EXISTS (
      SELECT 1
      FROM de_thi
      WHERE ma_ma_tran = @mt_lt
        AND ma_phien_ban = 'PHIEN_BAN_01'
  );

-- Lay ma de thi
SET @de_ct = (
    SELECT ma_de_thi
    FROM de_thi
    WHERE ma_ma_tran = @mt_ct
      AND ma_phien_ban = 'PHIEN_BAN_01'
    ORDER BY ma_de_thi
    LIMIT 1
);

SET @de_cs = (
    SELECT ma_de_thi
    FROM de_thi
    WHERE ma_ma_tran = @mt_cs
      AND ma_phien_ban = 'PHIEN_BAN_01'
    ORDER BY ma_de_thi
    LIMIT 1
);

SET @de_lt = (
    SELECT ma_de_thi
    FROM de_thi
    WHERE ma_ma_tran = @mt_lt
      AND ma_phien_ban = 'PHIEN_BAN_01'
    ORDER BY ma_de_thi
    LIMIT 1
);


-- 11. CAU_HOI_TRONG_DE
INSERT INTO cau_hoi_trong_de(ma_de_thi,ma_hoc_phan,ma_cau_hoi,thu_tu_cau_hoi,thu_tu_lua_chon,ban_chup_noi_dung)
SELECT @de_ct,@ctdl,q.ma_cau_hoi,ROW_NUMBER() OVER(ORDER BY q.ma_cau_hoi_code),JSON_ARRAY('A','B','C','D'),
JSON_OBJECT('ma_cau_hoi_code',q.ma_cau_hoi_code,'noi_dung_cau_hoi',q.noi_dung_cau_hoi,'cac_lua_chon',q.cac_lua_chon,'dap_an',q.dap_an,'giai_thich',q.giai_thich)
FROM cau_hoi q WHERE q.ma_hoc_phan=@ctdl AND q.ma_cau_hoi_code LIKE 'CTDL_Q%'
AND NOT EXISTS(SELECT 1 FROM cau_hoi_trong_de x WHERE x.ma_de_thi=@de_ct AND x.ma_cau_hoi=q.ma_cau_hoi);
INSERT INTO cau_hoi_trong_de(ma_de_thi,ma_hoc_phan,ma_cau_hoi,thu_tu_cau_hoi,thu_tu_lua_chon,ban_chup_noi_dung)
SELECT @de_cs,@csdl,q.ma_cau_hoi,ROW_NUMBER() OVER(ORDER BY q.ma_cau_hoi_code),JSON_ARRAY('A','B','C','D'),
JSON_OBJECT('ma_cau_hoi_code',q.ma_cau_hoi_code,'noi_dung_cau_hoi',q.noi_dung_cau_hoi,'cac_lua_chon',q.cac_lua_chon,'dap_an',q.dap_an,'giai_thich',q.giai_thich)
FROM cau_hoi q WHERE q.ma_hoc_phan=@csdl AND q.ma_cau_hoi_code LIKE 'CSDL_Q%'
AND NOT EXISTS(SELECT 1 FROM cau_hoi_trong_de x WHERE x.ma_de_thi=@de_cs AND x.ma_cau_hoi=q.ma_cau_hoi);
INSERT INTO cau_hoi_trong_de(ma_de_thi,ma_hoc_phan,ma_cau_hoi,thu_tu_cau_hoi,thu_tu_lua_chon,ban_chup_noi_dung)
SELECT @de_lt,@ltw,q.ma_cau_hoi,ROW_NUMBER() OVER(ORDER BY q.ma_cau_hoi_code),JSON_ARRAY('A','B','C','D'),
JSON_OBJECT('ma_cau_hoi_code',q.ma_cau_hoi_code,'noi_dung_cau_hoi',q.noi_dung_cau_hoi,'cac_lua_chon',q.cac_lua_chon,'dap_an',q.dap_an,'giai_thich',q.giai_thich)
FROM cau_hoi q WHERE q.ma_hoc_phan=@ltw AND q.ma_cau_hoi_code LIKE 'LTW_Q%'
AND NOT EXISTS(SELECT 1 FROM cau_hoi_trong_de x WHERE x.ma_de_thi=@de_lt AND x.ma_cau_hoi=q.ma_cau_hoi);

COMMIT;

-- KET QUA KIEM TRA
-- KET QUA KIEM TRA 11 BANG
SELECT 'nguoi_dung' AS bang, COUNT(*) AS so_luong FROM nguoi_dung
UNION ALL
SELECT 'don_vi', COUNT(*) FROM don_vi
UNION ALL
SELECT 'hoc_phan', COUNT(*) FROM hoc_phan
UNION ALL
SELECT 'chuong_kien_thuc', COUNT(*) FROM chuong_kien_thuc
UNION ALL
SELECT 'chuan_dau_ra', COUNT(*) FROM chuan_dau_ra
UNION ALL
SELECT 'chuong_chuan_dau_ra', COUNT(*) FROM chuong_chuan_dau_ra
UNION ALL
SELECT 'cau_hoi', COUNT(*) FROM cau_hoi
UNION ALL
SELECT 'ma_tran_de', COUNT(*) FROM ma_tran_de
UNION ALL
SELECT 'chi_tiet_ma_tran', COUNT(*) FROM chi_tiet_ma_tran
UNION ALL
SELECT 'de_thi', COUNT(*) FROM de_thi
UNION ALL
SELECT 'cau_hoi_trong_de', COUNT(*) FROM cau_hoi_trong_de;