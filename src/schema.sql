
CREATE DATABASE IF NOT EXISTS quan_ly_ngan_hang_cau_hoi
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE quan_ly_ngan_hang_cau_hoi;

-- 1. Nguoi dung
CREATE TABLE nguoi_dung (
  ma_nguoi_dung BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  ten_dang_nhap VARCHAR(100) NOT NULL UNIQUE,
  mat_khau_bam VARCHAR(255) NOT NULL,
  ho_ten VARCHAR(255) NOT NULL,
  vai_tro VARCHAR(50) NOT NULL,
  ma_don_vi BIGINT UNSIGNED NULL,
  trang_thai VARCHAR(20) NOT NULL DEFAULT 'HOAT_DONG',
  doi_mat_khau TINYINT(1) NOT NULL DEFAULT 0,
  lan_dang_nhap_cuoi DATETIME NULL,
  nguoi_cap_tai_khoan BIGINT UNSIGNED NULL,
  ngay_tao TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ngay_cap_nhat TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CHECK (trang_thai IN ('HOAT_DONG','NGUNG_HOAT_DONG','BI_KHOA')),
  CHECK (vai_tro IN ('ADMIN','GIANG_VIEN'))
) ENGINE=InnoDB;

-- 2. Khoa va bo mon
CREATE TABLE don_vi (
  ma_don_vi BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ten_don_vi VARCHAR(255) NOT NULL,
  loai_don_vi VARCHAR(20) NOT NULL DEFAULT 'BO_MON',
  ma_don_vi_cap_tren BIGINT UNSIGNED NULL,
  trang_thai VARCHAR(20) NOT NULL DEFAULT 'HOAT_DONG',
  CONSTRAINT fk_don_vi_cap_tren FOREIGN KEY (ma_don_vi_cap_tren)
    REFERENCES don_vi(ma_don_vi) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT uq_don_vi_ten_cap_tren UNIQUE (ten_don_vi, ma_don_vi_cap_tren),
  CHECK (loai_don_vi IN ('KHOA','BO_MON')),
  CHECK (trang_thai IN ('HOAT_DONG','NGUNG_HOAT_DONG'))
) ENGINE=InnoDB;

-- Nguoi dung thuoc don vi (them sau khi co bang don_vi)
ALTER TABLE nguoi_dung
  ADD CONSTRAINT fk_nguoi_dung_don_vi FOREIGN KEY (ma_don_vi)
    REFERENCES don_vi(ma_don_vi) ON UPDATE CASCADE ON DELETE SET NULL;

-- 3. Hoc phan
CREATE TABLE hoc_phan (
  ma_hoc_phan BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_don_vi BIGINT UNSIGNED NULL,
  nguoi_tao BIGINT UNSIGNED NULL,           -- giảng viên phụ trách (tạo) học phần
  ma_hoc_phan_code VARCHAR(50) NOT NULL,
  ten_hoc_phan VARCHAR(255) NOT NULL,
  mo_ta TEXT NULL,
  trang_thai VARCHAR(20) NOT NULL DEFAULT 'HOAT_DONG',
  ngay_tao TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_hoc_phan_don_vi FOREIGN KEY (ma_don_vi)
    REFERENCES don_vi(ma_don_vi) ON UPDATE CASCADE ON DELETE SET NULL,
  CONSTRAINT fk_hoc_phan_nguoi_tao FOREIGN KEY (nguoi_tao)
    REFERENCES nguoi_dung(ma_nguoi_dung) ON UPDATE CASCADE ON DELETE SET NULL,
  UNIQUE KEY uq_hoc_phan_nguoi_tao_code (nguoi_tao, ma_hoc_phan_code),
  CHECK (trang_thai IN ('HOAT_DONG','NGUNG_HOAT_DONG'))
) ENGINE=InnoDB;

-- 4. Chuong, bai, muc kien thuc
CREATE TABLE chuong_kien_thuc (
  ma_chuong BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ma_chuong_cha BIGINT UNSIGNED NULL,
  ma_chuong_code VARCHAR(50) NOT NULL,
  ten_chuong VARCHAR(255) NOT NULL,
  mo_ta TEXT NULL,
  thu_tu_hien_thi INT UNSIGNED NOT NULL DEFAULT 1,
  trang_thai VARCHAR(20) NOT NULL DEFAULT 'HOAT_DONG',
  UNIQUE (ma_hoc_phan, ma_chuong_code),
  UNIQUE (ma_chuong, ma_hoc_phan),
  CONSTRAINT fk_chuong_hoc_phan FOREIGN KEY (ma_hoc_phan)
    REFERENCES hoc_phan(ma_hoc_phan) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_chuong_cha_cung_hoc_phan FOREIGN KEY (ma_chuong_cha, ma_hoc_phan)
    REFERENCES chuong_kien_thuc(ma_chuong, ma_hoc_phan) ON UPDATE CASCADE ON DELETE CASCADE,
  CHECK (thu_tu_hien_thi >= 1),
  CHECK (trang_thai IN ('HOAT_DONG','NGUNG_HOAT_DONG'))
) ENGINE=InnoDB;

-- 5. Chuan dau ra
CREATE TABLE chuan_dau_ra (
  ma_chuan_dau_ra BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ma_chuan_code VARCHAR(50) NOT NULL,
  noi_dung_chuan_dau_ra TEXT NOT NULL,
  thu_tu_hien_thi INT UNSIGNED NOT NULL DEFAULT 1,
  trang_thai VARCHAR(20) NOT NULL DEFAULT 'HOAT_DONG',
  UNIQUE (ma_hoc_phan, ma_chuan_code),
  UNIQUE (ma_chuan_dau_ra, ma_hoc_phan),
  CONSTRAINT fk_cdr_hoc_phan FOREIGN KEY (ma_hoc_phan)
    REFERENCES hoc_phan(ma_hoc_phan) ON UPDATE CASCADE ON DELETE CASCADE,
  CHECK (thu_tu_hien_thi >= 1),
  CHECK (trang_thai IN ('HOAT_DONG','NGUNG_HOAT_DONG'))
) ENGINE=InnoDB;

-- 6. Lien ket chuong kien thuc voi chuan dau ra
  CREATE TABLE chuong_chuan_dau_ra (
  ma_lien_ket BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ma_chuong BIGINT UNSIGNED NOT NULL,
  ma_chuan_dau_ra BIGINT UNSIGNED NOT NULL,
  ghi_chu TEXT NULL,
  UNIQUE (ma_chuong, ma_chuan_dau_ra),
  UNIQUE (ma_lien_ket, ma_hoc_phan),
  CONSTRAINT fk_lien_ket_chuong FOREIGN KEY (ma_chuong, ma_hoc_phan)
    REFERENCES chuong_kien_thuc(ma_chuong, ma_hoc_phan)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_lien_ket_cdr FOREIGN KEY (ma_chuan_dau_ra, ma_hoc_phan)
    REFERENCES chuan_dau_ra(ma_chuan_dau_ra, ma_hoc_phan)
    ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB;


-- 7. Ngan hang cau hoi
CREATE TABLE cau_hoi (
  ma_cau_hoi BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_cau_hoi_code VARCHAR(100) NOT NULL,
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ma_lien_ket_chuong_cdr BIGINT UNSIGNED NOT NULL,
  dang_cau_hoi VARCHAR(30) NOT NULL,
  muc_do_kho VARCHAR(20) NOT NULL,
  noi_dung_cau_hoi TEXT NOT NULL,
  cac_lua_chon JSON NULL,
  dap_an JSON NOT NULL,
  giai_thich TEXT NULL,
  trang_thai VARCHAR(20) NOT NULL DEFAULT 'HOAT_DONG',
  so_lan_su_dung INT UNSIGNED NOT NULL DEFAULT 0,
  nguoi_tao BIGINT UNSIGNED NULL,
  ngay_tao TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ngay_cap_nhat TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE (ma_cau_hoi, ma_hoc_phan),
  UNIQUE KEY uq_cau_hoi_hoc_phan_code (ma_hoc_phan, ma_cau_hoi_code),
  CONSTRAINT fk_cau_hoi_lien_ket FOREIGN KEY (ma_lien_ket_chuong_cdr, ma_hoc_phan)
    REFERENCES chuong_chuan_dau_ra(ma_lien_ket, ma_hoc_phan)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_cau_hoi_nguoi_tao FOREIGN KEY (nguoi_tao)
    REFERENCES nguoi_dung(ma_nguoi_dung) ON UPDATE CASCADE ON DELETE SET NULL,
  CHECK (dang_cau_hoi IN ('NHIEU_LUA_CHON','DUNG_SAI','GHEP_HOP','DIEN_KHUYET')),
  CHECK (muc_do_kho IN ('DE','TRUNG_BINH','KHO')),
  CHECK (trang_thai IN ('HOAT_DONG','NGUNG_HOAT_DONG','NHAP','CHO_DUYET')),
  CHECK (so_lan_su_dung >= 0)
) ENGINE=InnoDB;

CREATE INDEX idx_cau_hoi_thong_ke
  ON cau_hoi (ma_hoc_phan, ma_lien_ket_chuong_cdr, dang_cau_hoi, muc_do_kho, trang_thai);

-- 7b. Phan cong giang day: mot hoc phan do nhieu giang vien day (quan tri vien phan cong)
CREATE TABLE phan_cong_giang_day (
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ma_nguoi_dung BIGINT UNSIGNED NOT NULL,
  ngay_phan_cong TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (ma_hoc_phan, ma_nguoi_dung),
  KEY idx_phan_cong_giang_vien (ma_nguoi_dung),
  CONSTRAINT fk_phan_cong_hoc_phan FOREIGN KEY (ma_hoc_phan)
    REFERENCES hoc_phan(ma_hoc_phan) ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_phan_cong_giang_vien FOREIGN KEY (ma_nguoi_dung)
    REFERENCES nguoi_dung(ma_nguoi_dung) ON UPDATE CASCADE ON DELETE CASCADE
) ENGINE=InnoDB;

-- 8. Ma tran kien thuc / de cuong de thi
--    Quan tri vien import; nguoi_tao la tai khoan quan tri da import.
--    NHAP: chi quan tri vien thay; DANG_SU_DUNG: giang vien phu trach hoc phan dung de sinh de.
CREATE TABLE ma_tran_de (
  ma_ma_tran BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ten_ma_tran VARCHAR(255) NOT NULL,
  thoi_gian_lam_bai_phut INT UNSIGNED NOT NULL,
  tong_so_cau_muc_tieu INT UNSIGNED NOT NULL,
  nganh_ma_lop VARCHAR(255) NULL,            -- Ngành / mã lớp ghi trên mẫu ma trận
  trang_thai VARCHAR(20) NOT NULL DEFAULT 'NHAP',
  nguon VARCHAR(20) NOT NULL DEFAULT 'IMPORT', -- IMPORT: quản trị viên import (thi kết thúc HP); GIANG_VIEN: giảng viên tự lập (thi giữa kỳ, chỉ người tạo thấy); TU_DONG: tự lập khi sinh đề nhanh
  muc_dich VARCHAR(20) NOT NULL DEFAULT 'THI', -- THI: dùng cho đề thi; KIEM_TRA: dùng cho bài kiểm tra
  nguoi_tao BIGINT UNSIGNED NOT NULL,
  ngay_tao TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ngay_cap_nhat TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE (ma_ma_tran, ma_hoc_phan),
  CONSTRAINT fk_ma_tran_hoc_phan FOREIGN KEY (ma_hoc_phan)
    REFERENCES hoc_phan(ma_hoc_phan) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_ma_tran_nguoi_tao FOREIGN KEY (nguoi_tao)
    REFERENCES nguoi_dung(ma_nguoi_dung) ON UPDATE CASCADE ON DELETE RESTRICT,
  CHECK (thoi_gian_lam_bai_phut > 0),
  CHECK (tong_so_cau_muc_tieu > 0),
  CHECK (trang_thai IN ('NHAP','DANG_SU_DUNG','DA_LUU_TRU')),
  CHECK (muc_dich IN ('THI','KIEM_TRA'))
) ENGINE=InnoDB;

-- 9. Chi tiet cac o ma tran
CREATE TABLE chi_tiet_ma_tran (
  ma_chi_tiet BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_ma_tran BIGINT UNSIGNED NOT NULL,
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ma_lien_ket_chuong_cdr BIGINT UNSIGNED NOT NULL,
  dang_cau_hoi VARCHAR(30) NOT NULL,
  muc_do_kho VARCHAR(20) NOT NULL,
  so_cau_yeu_cau INT UNSIGNED NOT NULL DEFAULT 0,
  thu_tu_hien_thi INT UNSIGNED NOT NULL DEFAULT 1,
  UNIQUE (ma_ma_tran, ma_lien_ket_chuong_cdr, dang_cau_hoi, muc_do_kho),
  CONSTRAINT fk_chi_tiet_ma_tran FOREIGN KEY (ma_ma_tran, ma_hoc_phan)
    REFERENCES ma_tran_de(ma_ma_tran, ma_hoc_phan)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_chi_tiet_lien_ket FOREIGN KEY (ma_lien_ket_chuong_cdr, ma_hoc_phan)
    REFERENCES chuong_chuan_dau_ra(ma_lien_ket, ma_hoc_phan)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CHECK (dang_cau_hoi IN ('NHIEU_LUA_CHON','DUNG_SAI','GHEP_HOP','DIEN_KHUYET')),
  CHECK (muc_do_kho IN ('DE','TRUNG_BINH','KHO')),
  CHECK (thu_tu_hien_thi >= 1)
) ENGINE=InnoDB;

CREATE INDEX idx_chi_tiet_ma_tran_bao_cao
  ON chi_tiet_ma_tran (ma_ma_tran, ma_lien_ket_chuong_cdr);

-- 10. De thi
CREATE TABLE de_thi (
  ma_de_thi BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_ma_tran BIGINT UNSIGNED NOT NULL,
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ma_phien_ban VARCHAR(50) NOT NULL,
  ten_de_thi VARCHAR(255) NULL,
  trang_thai VARCHAR(20) NOT NULL DEFAULT 'NHAP',
  thoi_diem_sinh_de DATETIME NULL,
  thoi_diem_duyet DATETIME NULL,
  nguoi_tao BIGINT UNSIGNED NULL,
  UNIQUE (ma_ma_tran, ma_phien_ban),
  UNIQUE (ma_de_thi, ma_hoc_phan),
  CONSTRAINT fk_de_thi_ma_tran FOREIGN KEY (ma_ma_tran, ma_hoc_phan)
    REFERENCES ma_tran_de(ma_ma_tran, ma_hoc_phan)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_de_thi_nguoi_tao FOREIGN KEY (nguoi_tao)
    REFERENCES nguoi_dung(ma_nguoi_dung) ON UPDATE CASCADE ON DELETE SET NULL,
  CHECK (trang_thai IN ('NHAP','DA_SINH','DA_DUYET','DA_LUU_TRU'))
) ENGINE=InnoDB;

-- 11. Cac cau hoi trong de thi
CREATE TABLE cau_hoi_trong_de (
  ma_ban_ghi BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ma_de_thi BIGINT UNSIGNED NOT NULL,
  ma_hoc_phan BIGINT UNSIGNED NOT NULL,
  ma_cau_hoi BIGINT UNSIGNED NOT NULL,
  thu_tu_cau_hoi INT UNSIGNED NOT NULL,
  thu_tu_lua_chon JSON NULL,
  ban_chup_noi_dung JSON NULL,
  UNIQUE (ma_de_thi, ma_cau_hoi),
  UNIQUE (ma_de_thi, thu_tu_cau_hoi),
  CONSTRAINT fk_cau_hoi_trong_de_de_thi FOREIGN KEY (ma_de_thi, ma_hoc_phan)
    REFERENCES de_thi(ma_de_thi, ma_hoc_phan)
    ON UPDATE CASCADE ON DELETE CASCADE,
  CONSTRAINT fk_cau_hoi_trong_de_cau_hoi FOREIGN KEY (ma_cau_hoi, ma_hoc_phan)
    REFERENCES cau_hoi(ma_cau_hoi, ma_hoc_phan)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  CHECK (thu_tu_cau_hoi >= 1)
) ENGINE=InnoDB;
