# 📝 QuizMatrix – Hệ thống sinh đề trắc nghiệm tự động theo ma trận đề

Ứng dụng web hỗ trợ giảng viên tạo đề kiểm tra trắc nghiệm từ ngân hàng câu hỏi có sẵn. Mọi đề đều sinh theo ma trận đề, gồm các tiêu chí chương, chuẩn đầu ra, mức độ và số câu. Hệ thống có thêm các bước kiểm tra khả năng đáp ứng, chọn câu không trùng, duyệt đề, tạo nhiều mã đề hoán vị và in đề kèm đáp án.

> Đồ án thực tập chuyên ngành – Khoa Công nghệ Thông tin, Trường Kỹ thuật và Công nghệ, Đại học Trà Vinh.
> Sinh viên thực hiện: **Thạch Thị Ngọc Trâm** (MSSV 110123057, lớp DA23TTB) – GVHD: **ThS. Nguyễn Ngọc Đan Thanh**.

![Node.js](https://img.shields.io/badge/Node.js-18%2B-green)
![Express](https://img.shields.io/badge/Express-4-lightgrey)
![MySQL](https://img.shields.io/badge/MySQL-8.0%2B-orange)
![Bootstrap](https://img.shields.io/badge/Bootstrap-5-purple)
![Docker](https://img.shields.io/badge/Docker-Compose-blue)

## 📋 Mục lục

-   [Tính năng chính](#-tính-năng-chính)
-   [Công nghệ sử dụng](#️-công-nghệ-sử-dụng)
-   [Yêu cầu hệ thống](#-yêu-cầu-hệ-thống)
-   [Cài đặt](#-cài-đặt)
-   [Cấu trúc thư mục](#-cấu-trúc-thư-mục)
-   [Hướng dẫn sử dụng](#-hướng-dẫn-sử-dụng)
-   [Phân quyền](#-phân-quyền)
-   [Cơ sở dữ liệu](#️-cơ-sở-dữ-liệu)
-   [Thuật toán sinh đề](#-thuật-toán-sinh-đề)
-   [API chính](#-api-chính)
-   [Kiểm thử](#-kiểm-thử)
-   [Xử lý sự cố](#-xử-lý-sự-cố)

## ✨ Tính năng chính

### 🗂️ Quản lý danh mục (Quản trị viên)

-   **Tài khoản**: tạo, cập nhật, khoá/mở tài khoản và cấp lại mật khẩu cho quản trị viên và giảng viên.
-   **Đơn vị**: quản lý khoa và bộ môn theo dạng cây (đơn vị cấp trên – cấp dưới).
-   **Học phần & phân công**: tạo học phần và phân công một hoặc nhiều giảng viên giảng dạy.
-   **Chương và chuẩn đầu ra (CĐR)**: chương có thể phân cấp cha – con. Mã CĐR theo mẫu của khoa là `A`, `B`, `C`, … Giữa chương và CĐR là quan hệ nhiều – nhiều.

### 📚 Ngân hàng câu hỏi

-   **Import từ CSV/Excel**: mỗi dạng câu có một file mẫu riêng. Hệ thống kiểm tra cột bắt buộc, đáp án, học phần – chương – CĐR, trùng mã và trùng nội dung. Lỗi được báo theo từng dòng; nếu còn lỗi thì không dòng nào được nhập.
-   **Tự sinh mã câu hỏi** `<MÃ HP>-Q0001…` khi để trống.
-   **Xem/lọc** theo học phần, chương, CĐR, dạng câu, mức độ và trạng thái.
-   **Ngừng/kích hoạt** câu hỏi. Chỉ câu `HOAT_DONG` được dùng để sinh đề.

### 🧮 Ma trận đề

-   **Ma trận thi kết thúc học phần**: quản trị viên import từ file Word (`.docx`/`.doc`) theo mẫu BM04 của khoa. Hệ thống kiểm tra tổng hàng, tổng cột và tổng số câu. Ma trận có thể lưu nháp, áp dụng hoặc lưu trữ.
-   **Ma trận kiểm tra giữa kỳ**: giảng viên tự lập bằng cách chọn chương rồi nhập số câu Dễ / Trung bình / Khó cho từng chương. Ma trận này chỉ người tạo nhìn thấy.
-   **Kiểm tra khả năng đáp ứng**: mỗi ô của ma trận được so số câu cần với số câu khả dụng. Còn ô thiếu câu thì không cho sinh đề.

### 🎲 Sinh đề và quản lý đề

-   **Sinh đề tự động** đúng ma trận và không trùng câu trong đề. Hệ thống ưu tiên câu ít được sử dụng, các câu còn lại chọn ngẫu nhiên. Có thể nhập **seed** để tái lập đúng bộ đề.
-   **Xem trước, đổi từng câu, sinh lại toàn bộ** trước khi duyệt. Có thống kê mức trùng với các đề đã duyệt.
-   **Tạo 1–50 mã đề hoán vị** (101, 102, …) từ một đề gốc: hoán vị thứ tự câu và/hoặc phương án. Giữa hai mã đề bất kỳ, ít nhất 70% vị trí đáp án khác nhau.
-   **Duyệt và lưu**: hệ thống chụp lại nội dung từng câu (snapshot), nên sửa câu gốc sau này không làm đổi đề. Số lần sử dụng của mỗi câu tăng thêm 1.
-   **In đề và đáp án** theo mẫu đề thi kết thúc học phần. Đáp án giữa kỳ in thành một bảng. Có thể lưu PDF từ trình duyệt.

### 📊 Thống kê

-   Thống kê câu hỏi theo chương, mức độ, dạng câu; đề đã sinh; số lần sử dụng câu hỏi.

## 🛠️ Công nghệ sử dụng

### Backend

-   **Node.js 18+ / Express 4**: máy chủ web và REST API.
-   **mysql2**: kết nối MySQL, dùng câu lệnh tham số hoá (chống SQL Injection).
-   **multer**: nhận file tải lên (câu hỏi, ma trận).
-   **xlsx (SheetJS)**: đọc CSV/Excel và đọc file Word ma trận (`.docx`, `.doc`).
-   **crypto.scrypt** (có sẵn trong Node.js): băm mật khẩu.

### Frontend

-   **HTML, CSS, JavaScript** thuần.
-   **Bootstrap 5** và **Bootstrap Icons**.

### Cơ sở dữ liệu và triển khai

-   **MySQL 8**: 11 bảng chính và bảng liên kết phân công giảng dạy. Có khoá ngoại, CHECK và UNIQUE để đảm bảo toàn vẹn dữ liệu.
-   **Docker Compose**: chạy MySQL và ứng dụng bằng một lệnh.

### Bảo mật

-   Mật khẩu băm bằng `scrypt`. Bắt buộc đổi mật khẩu ở lần đăng nhập đầu.
-   Phiên đăng nhập bằng cookie `HttpOnly`, `SameSite=Lax`.
-   Nhập sai mật khẩu 5 lần liên tiếp thì tạm khoá đăng nhập 5 phút.
-   Phân quyền theo vai trò (`ADMIN` / `GIANG_VIEN`), kiểm tra ở phía server. Dữ liệu của giảng viên được giới hạn theo học phần được phân công.

## 💻 Yêu cầu hệ thống

**Cách 1 – Docker (khuyến nghị):**

-   Docker Desktop (Windows/macOS) hoặc Docker Engine + Compose (Linux).

**Cách 2 – Chạy trực tiếp:**

-   **Node.js** 18 trở lên (khuyến nghị bản LTS 22).
-   **MySQL** 8.0 trở lên.

## 📥 Cài đặt

### 1. Tải mã nguồn

```bash
git clone https://github.com/<tai-khoan>/QuizMatrix.git
cd QuizMatrix
```

### 2. Tạo file `.env`

Sao chép `.env.example` thành `.env`, rồi sửa các giá trị:

```env
PORT=3000
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=mat_khau_mysql_cua_ban
DB_NAME=quan_ly_ngan_hang_cau_hoi
SESSION_SECRET=chuoi_ngau_nhien_toi_thieu_32_ky_tu
ADMIN_DEFAULT_PASSWORD=Admin@123
LECTURER_DEFAULT_PASSWORD=Giangvien@123
```

> Không để dấu nháy quanh giá trị và **không đưa `.env` lên GitHub**.

### 3a. Chạy bằng Docker

```bash
docker compose up -d --build
```

-   Lần chạy đầu, MySQL tự tạo bảng (`schema.sql`) và nạp dữ liệu mẫu (`seed.sql`).
-   Ứng dụng: `http://localhost:3000`
-   MySQL từ máy ngoài: cổng `3307`.

Một số lệnh hữu ích:

```bash
docker compose logs -f app       # xem log ứng dụng
docker compose restart app       # khởi động lại ứng dụng
docker compose down              # dừng (GIỮ dữ liệu)
docker compose down -v           # dừng và XOÁ toàn bộ dữ liệu
```

### 3b. Chạy trực tiếp

```bash
mysql -u root -p -e "CREATE DATABASE quan_ly_ngan_hang_cau_hoi CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;"
mysql -u root -p quan_ly_ngan_hang_cau_hoi < schema.sql
mysql -u root -p quan_ly_ngan_hang_cau_hoi < seed.sql

npm install
npm start          # hoặc: npm run dev (tự khởi động lại khi sửa code)
```

Mở trình duyệt tại `http://localhost:3000`.

### Tài khoản mặc định

| Tên đăng nhập | Mật khẩu ban đầu | Vai trò    |
| ------------- | ---------------- | ---------- |
| admin         | Admin@123        | Quản trị   |
| giangvien     | Giangvien@123    | Giảng viên |

Cả hai tài khoản sẽ được yêu cầu đổi mật khẩu ở lần đăng nhập đầu.

### Dữ liệu mẫu

-   `seed.sql`: chỉ có tài khoản, đơn vị và 3 học phần (CTDL, CSDL, LTW) đã phân công cho `giangvien`. Câu hỏi và ma trận được import sau. File có thể chạy lại nhiều lần mà không tạo dữ liệu trùng.
-   `seed-day-du.sql`: bộ dữ liệu mẫu đầy đủ hơn.
-   `reset-noi-dung.sql`: xoá chương, CĐR, câu hỏi, ma trận và đề. Tài khoản, đơn vị và học phần được giữ lại để import lại từ đầu.

## 📁 Cấu trúc thư mục

```
QuizMatrix/
├── server.js                 # Khởi tạo Express, gắn route, phân quyền
├── db.js                     # Kết nối MySQL (pool)
├── lib/
│   ├── exam-picker.js        # Thuật toán chọn câu, đề gốc + mã đề hoán vị
│   ├── word-matrix.js        # Đọc file Word ma trận (BM04)
│   ├── matrix-file.js        # Kiểm tra / đối chiếu dữ liệu ma trận
│   └── outcome-code.js       # Quy tắc mã CĐR A, B, …, Z, AA…
├── middleware/
│   ├── auth.js               # Đăng nhập, phiên, chặn trang theo vai trò
│   └── scope.js              # Giới hạn dữ liệu theo học phần được phân công
├── routes/
│   ├── auth.js               # /api/auth
│   ├── admin.js              # /api/admin (tài khoản, thống kê)
│   ├── admin-hocphan.js      # /api/admin/hocphan (học phần, phân công)
│   ├── admin-matran.js       # /api/admin/matran (import ma trận)
│   ├── donvi.js              # /api/donvi
│   ├── hocphan.js            # /api/hocphan (chương, CĐR, liên kết)
│   ├── questions.js          # /api/questions, /api/admin/cauhoi
│   ├── matrande.js           # /api/matrande (xem, kiểm tra đáp ứng)
│   ├── sinhde.js             # /api/sinhde (sinh đề, ma trận giữa kỳ, lưu đề)
│   ├── dethi.js              # /api/dethi (đề đã duyệt)
│   └── dashboard.js          # /api/dashboard
├── public/                   # Giao diện
│   ├── admin/                # Khu quản trị
│   ├── js/  css/  components/
│   ├── login.html  index.html  questions.html  hocphan.html
│   └── matrande.html  sinhde.html  dethi.html  doi-mat-khau.html
├── templates/
│   └── file_mau_ma_tran.docx # Mẫu ma trận BM04
├── migrations/               # Script nâng cấp CSDL (chạy tay nếu cần)
├── tests/                    # Kiểm thử thuật toán và import ma trận
├── schema.sql                # Tạo bảng
├── seed.sql                  # Dữ liệu mẫu tối thiểu
├── Dockerfile
├── docker-compose.yml
├── .env.example
└── package.json
```

## 📖 Hướng dẫn sử dụng

### Quy trình tổng quát

```
Quản trị: tạo học phần → phân công giảng viên → import câu hỏi → import ma trận thi kết thúc
Giảng viên: (lập ma trận giữa kỳ) → sinh đề → xem trước/đổi câu → duyệt → tạo mã đề → in đề, đáp án
```

### Quản trị viên

1. **Học phần & phân công** (`/admin/hocphan.html`): tạo học phần và chọn giảng viên dạy.
2. **Ngân hàng câu hỏi** (`/admin/cauhoi.html`): tải file mẫu, điền câu hỏi, sau đó bấm **Kiểm tra** và **Nhập**.
3. **Ma trận đề** (`/admin/matran.html`): chọn học phần, chọn file Word ma trận theo mẫu BM04, bấm **Kiểm tra file**, rồi **Lưu ma trận** (áp dụng ngay hoặc lưu nháp).
4. **Tài khoản**, **Đơn vị**, **Thống kê**: quản trị hệ thống.

### Giảng viên

1. **Ma trận đề** (`/matrande.html`): xem ma trận của khoa và các ô còn thiếu câu. Có thể lập ma trận giữa kỳ.
2. **Sinh đề** (`/sinhde.html`): chọn loại kỳ thi, ma trận và số mã đề, rồi bấm **Sinh đề**.
3. Xem trước đề: đổi câu hoặc sinh lại nếu cần, rồi nhập tên đề và bấm **Duyệt và lưu**.
4. **Đề thi** (`/dethi.html`): chọn mã đề, sau đó **In đề** hoặc **In đáp án**.

## 🔐 Phân quyền

| Chức năng                    | Quản trị | Giảng viên             |
| ---------------------------- | :------: | :--------------------: |
| Tài khoản, đơn vị            |    ✅    |           ❌           |
| Học phần, chương, CĐR        |    ✅    |      👁️ chỉ xem        |
| Phân công giảng dạy          |    ✅    |           ❌           |
| Import / sửa câu hỏi         |    ✅    |      👁️ chỉ xem        |
| Import ma trận thi kết thúc  |    ✅    |      👁️ chỉ xem        |
| Lập ma trận giữa kỳ          |    –     |           ✅           |
| Sinh, duyệt đề, tạo mã đề    |    –     |           ✅           |
| In đề và đáp án              |    –     |           ✅           |
| Thống kê                     |    ✅    |  ✅ (học phần của mình) |

-   Mọi trang và API (trừ trang đăng nhập) đều yêu cầu đăng nhập.
-   Giảng viên gọi API ghi vào phần chỉ xem sẽ nhận mã **403**.
-   Giảng viên chỉ thấy dữ liệu của các học phần được phân công.

## 🗄️ Cơ sở dữ liệu

| Bảng                  | Nội dung                                                                    |
| --------------------- | --------------------------------------------------------------------------- |
| `nguoi_dung`          | Tài khoản, vai trò, trạng thái, mật khẩu băm                                |
| `don_vi`              | Khoa, bộ môn (có đơn vị cấp trên)                                           |
| `hoc_phan`            | Học phần và đơn vị phụ trách                                                |
| `phan_cong_giang_day` | Phân công giảng viên – học phần (nhiều – nhiều)                             |
| `chuong_kien_thuc`    | Chương của học phần (có chương cha)                                         |
| `chuan_dau_ra`        | Chuẩn đầu ra của học phần                                                   |
| `chuong_chuan_dau_ra` | Liên kết chương – CĐR                                                       |
| `cau_hoi`             | Câu hỏi: dạng, mức độ, nội dung, phương án, đáp án, số lần sử dụng          |
| `ma_tran_de`          | Thông tin chung của ma trận: thời gian, tổng số câu, trạng thái             |
| `chi_tiet_ma_tran`    | Số câu yêu cầu cho từng ô: (chương – CĐR) × dạng câu × mức độ               |
| `de_thi`              | Đề gốc và các mã đề, trạng thái duyệt                                       |
| `cau_hoi_trong_de`    | Câu trong đề, thứ tự câu, thứ tự phương án, bản chụp nội dung              |

Chi tiết cột và ràng buộc xem trong `schema.sql`. Khi khởi động, server tự bổ sung các cột mới nếu CSDL cũ còn thiếu.

## 🎯 Thuật toán sinh đề

Cài đặt trong `lib/exam-picker.js`.

1. Mỗi ô ma trận `c = (ℓ, f, d)` gồm liên kết chương – CĐR `ℓ`, dạng câu `f` và mức độ `d`, kèm số câu cần.
2. Hệ thống kiểm tra khả năng đáp ứng: mọi ô phải có đủ câu `HOAT_DONG`.
3. Với từng ô, câu ứng viên được sắp theo thứ tự: số lần đã dùng trong đợt, rồi `so_lan_su_dung` tăng dần, rồi số ngẫu nhiên có seed (mulberry32). Hệ thống lấy đủ số câu và không lấy câu đã chọn ở ô khác.
4. Kết quả là **đề gốc 101**. Các mã đề 102, 103, … giữ đúng bộ câu đó, chỉ hoán vị thứ tự câu và/hoặc phương án bằng thuật toán Fisher–Yates. Giữa hai mã đề, ít nhất 70% vị trí đáp án khác nhau.
5. Trước khi lưu, server kiểm tra lại toàn bộ đề với ma trận.

## 🔧 API chính

| Phương thức | Đường dẫn                           | Mô tả                                   |
| ----------- | ----------------------------------- | --------------------------------------- |
| POST        | `/api/auth/login`                   | Đăng nhập                               |
| POST        | `/api/auth/change-password`         | Đổi mật khẩu                            |
| GET         | `/api/questions`                    | Danh sách / lọc câu hỏi                 |
| POST        | `/api/admin/cauhoi/import/preview`  | Kiểm tra file câu hỏi                   |
| POST        | `/api/admin/cauhoi/import/commit`   | Nhập câu hỏi                            |
| POST        | `/api/admin/matran/import/preview`  | Kiểm tra file Word ma trận              |
| POST        | `/api/admin/matran/import/commit`   | Lưu ma trận                             |
| GET         | `/api/matrande/availability`        | Kiểm tra khả năng đáp ứng               |
| POST        | `/api/sinhde/midterm`               | Lập ma trận giữa kỳ                     |
| POST        | `/api/sinhde/generate`              | Sinh đề gốc và các mã đề                |
| POST        | `/api/sinhde/swap`                  | Đổi một câu trong bản xem trước         |
| POST        | `/api/sinhde/save`                  | Duyệt và lưu đề                         |
| GET         | `/api/dethi/:id`                    | Chi tiết đề đã duyệt (để in)            |

## 🧪 Kiểm thử

```bash
npm test
```

-   `tests/matrix-import.test.js`: đọc file Word ma trận, đối chiếu danh mục, kiểm tra tổng số câu.
-   `tests/exam-picker.test.js`: thuật toán sinh đề. Các trường hợp gồm: đủ câu, không trùng câu, đúng phân bố từng ô, cùng seed thì tái lập được, mã đề hoán vị khác đáp án ≥ 70%, ô thiếu câu, quy tắc tăng số lần sử dụng.

Các bài kiểm thử này không cần MySQL.

## 🐛 Xử lý sự cố

### Không đăng nhập được sau khi chạy Docker

```
Error: connect ECONNREFUSED
```

Ứng dụng có thể khởi động trước khi MySQL sẵn sàng. Ứng dụng tự thử kết nối lại 30 lần, mỗi lần cách 2 giây. Nếu vẫn lỗi:

```bash
docker compose restart app
```

### Bảng `nguoi_dung` trống / không có tài khoản mẫu

`schema.sql` và `seed.sql` chỉ chạy khi volume MySQL còn trống. Có hai cách xử lý:

```bash
# Cách 1: xoá dữ liệu và khởi tạo lại (MẤT dữ liệu cũ)
docker compose down -v
docker compose up -d --build

# Cách 2: nạp lại dữ liệu mẫu, giữ dữ liệu hiện có
docker exec -i examgen-mysql mysql -uroot -p<mat_khau> quan_ly_ngan_hang_cau_hoi < seed.sql
```

### Trùng tên container

```
Conflict. The container name "/examgen-mysql" is already in use
```

```bash
docker rm -f examgen-mysql examgen-app
docker compose up -d --build
```

### Lỗi `Unknown column` hoặc `Table doesn't exist`

Kiểm tra đã import `schema.sql` vào đúng database ghi trong `DB_NAME` chưa.

## 📄 Ghi chú

-   Không đưa `.env` và `node_modules/` lên GitHub.
-   Mã nguồn phục vụ mục đích học tập – đồ án thực tập chuyên ngành.
