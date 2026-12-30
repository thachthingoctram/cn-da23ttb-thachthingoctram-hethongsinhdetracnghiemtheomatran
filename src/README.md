# QuizMatrix Dashboard

Dashboard giao diện hiện đại cho hệ thống sinh đề thi theo ma trận, sử dụng HTML, Bootstrap 5, CSS, JavaScript, Node.js/Express và MySQL.

## 1. Yêu cầu
- Node.js 18 trở lên
- MySQL 8 trở lên
- CSDL `quan_ly_ngan_hang_cau_hoi` đã được tạo từ file SQL của dự án

## 2. Cài đặt
Mở terminal tại thư mục `QuizMatrixDashboard`:

```bash
npm install
```

Tạo file `.env` bằng cách sao chép `.env.example`, sau đó điền mật khẩu MySQL đúng trên máy của bạn:

```env
PORT=3000
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=mat_khau_mysql_cua_ban
DB_NAME=quan_ly_ngan_hang_cau_hoi
```

Không để dấu nháy quanh giá trị và không đưa `.env` lên GitHub.

## 3. Khởi chạy
```bash
npm run dev
```
Hoặc:
```bash
npm start
```
Mở trình duyệt tại `http://localhost:3000`.

## 4. Kiểm tra kết nối
- `http://localhost:3000/api/health`: kiểm tra server Node.js.
- `http://localhost:3000/api/dashboard/stats`: lấy dữ liệu thống kê dashboard từ MySQL.

## 5. Cấu trúc thư mục
```text
QuizMatrixDashboard/
├── public/
│   ├── index.html
│   ├── css/style.css
│   └── js/dashboard.js
├── routes/dashboard.js
├── db.js
├── server.js
├── package.json
├── .env.example
└── README.md
```

## 6. Các bảng đang được dùng
- `cau_hoi`: tổng số câu hỏi và phân bố theo `muc_do_kho`, `dang_cau_hoi`.
- `hoc_phan`: số học phần đang hoạt động.
- `ma_tran_de`, `chi_tiet_ma_tran`: số ma trận và cảnh báo tổng số câu trong ma trận không khớp.
- `de_thi`, `cau_hoi_trong_de`: đề thi gần đây và số câu mỗi đề.

Tên bảng/cột dựa trên file SQL người dùng cung cấp. Nếu gặp lỗi `Unknown column` hoặc `Table doesn't exist`, hãy kiểm tra đã import đúng file SQL vào đúng database hay chưa.

## Lưu ý
Đây là bước đầu gồm dashboard và API thống kê thật từ MySQL. Các liên kết sidebar ngoài Tổng quan đang là chỗ giữ chỗ giao diện; màn hình Ngân hàng câu hỏi, Ma trận, Sinh đề, Quản lý đề và đăng nhập/phân quyền sẽ được triển khai tiếp theo. Đăng nhập và bảo mật quyền truy cập chưa được bật ở bản dashboard đầu tiên.

## 7. Đăng nhập và phân quyền
- Mọi trang và API đều cần đăng nhập (trừ `/login.html` và `/api/health`).
- Hai vai trò trong bảng `nguoi_dung.vai_tro`, hai khu tách riêng:
  - `ADMIN` — chỉ dùng khu quản trị `/admin/` (bố cục sidebar): Tổng quan, Tài khoản người dùng, Đơn vị (khoa / bộ môn), Học phần & phân công, Ma trận đề, Thống kê. Quản trị viên không mở được trang và API nghiệp vụ của giảng viên.
  - `GIANG_VIEN` — các trang nghiệp vụ: Tổng quan, Học phần (chỉ xem), Ngân hàng câu hỏi (import), Ma trận đề (chỉ xem), Sinh đề thi, Đề thi. Không vào được `/admin/`, `/api/admin/*`, `/api/donvi/*` (trả 403). `/api/hocphan` và `/api/matrande` chỉ nhận GET với giảng viên.
- Dữ liệu tách theo giảng viên: mỗi học phần thuộc về giảng viên phụ trách (`hoc_phan.nguoi_tao`, do quản trị viên phân công). Giảng viên chỉ thấy và thao tác trên học phần của mình cùng chương, CĐR, câu hỏi, ma trận, đề thi thuộc các học phần đó; tài khoản mới cấp bắt đầu trống và tự thêm các học phần được phân công. Mã học phần duy nhất theo từng giảng viên, mã câu hỏi duy nhất trong từng học phần. Học phần mẫu cũ được giao cho tài khoản giảng viên đầu tiên (`giangvien`).
- Khi khởi động, server tự thêm các cột còn thiếu vào `nguoi_dung` (`ma_don_vi`, `doi_mat_khau`, `lan_dang_nhap_cuoi`, `nguoi_cap_tai_khoan`). File `migrations/2026-11-26_dang-nhap-phan-quyen.sql` dùng khi muốn tự chạy bằng tay.
- Tài khoản mẫu trong `seed.sql` (mật khẩu `TEMP_HASH_...`) được đặt mật khẩu ban đầu:
  - `admin` / `Admin@123`
  - `giangvien` / `Giangvien@123`
  Cả hai sẽ bị yêu cầu đổi mật khẩu ở lần đăng nhập đầu.
- Thêm vào `.env` một khoá ký phiên dài ít nhất 32 ký tự để phiên không mất khi khởi động lại:
  ```env
  SESSION_SECRET=chuoi_ngau_nhien_rat_dai_cua_ban
  ```
- Mật khẩu băm bằng `scrypt` (có sẵn trong Node.js, không cần cài thêm thư viện). Phiên là cookie `examgen_sid` (HttpOnly, SameSite=Lax), hết hạn sau 8 giờ hoặc 14 ngày khi chọn "Ghi nhớ đăng nhập". Khoá tài khoản, cấp lại mật khẩu hay đổi mật khẩu đều làm phiên cũ hết hiệu lực ngay.
- Nhập sai mật khẩu 5 lần liên tiếp thì tạm khoá đăng nhập 5 phút.

## 8. Quy tắc nghiệp vụ đã kiểm tra
- Import: thiếu cột bắt buộc / sai tên cột bị chặn ngay ở bước đọc file; mỗi dòng kiểm tra đáp án A/B/C/D, học phần – chương – CĐR – mức độ có tồn tại và đã liên kết, trùng mã hoặc trùng nội dung (trong file và với hệ thống). Có lỗi thì không nhập dòng nào.
- Ma trận: do quản trị viên import (xem mục 9). Tổng các ô phải bằng số lượng câu hỏi; ô thiếu câu chỉ là cảnh báo lúc import, trang Sinh đề chặn sinh khi còn ô thiếu.
- Sinh đề: chỉ sinh khi mọi ô đủ câu; mỗi mã đề không lặp câu, đúng số câu từng ô; server kiểm tra lại toàn bộ trước khi lưu.
- Duyệt đề: bản xem trước là đề **chưa duyệt** (sinh lại, đổi câu thoải mái). Bấm **Duyệt và lưu** thì đề chuyển *Đã duyệt*, ghi `thoi_diem_duyet`, chụp nội dung từng câu (`ban_chup_noi_dung`) nên sửa câu gốc không làm đổi đề. Đề đã duyệt không xóa được, chỉ lưu trữ / khôi phục. In đề, in đáp án và tải ma trận lấy từ dữ liệu đã duyệt.
- `so_lan_su_dung`: không đổi khi xem trước hay sinh lại; +1 cho mỗi đề được duyệt có chứa câu đó (quy tắc trong `lib/exam-picker.js → usageIncrements`, có kiểm thử).

## 9. Ma trận đề do quản trị viên import
Theo yêu cầu: ma trận **không do giảng viên tạo** mà có sẵn (khoa / bộ môn ban hành). Giảng viên chỉ import ngân hàng câu hỏi và sinh đề từ các ma trận đó.

Quy trình:
1. **Quản trị › Học phần & phân công** (`/admin/hocphan.html`): tạo học phần, chọn giảng viên phụ trách.
2. **Quản trị › Ma trận đề** (`/admin/matran.html`): chọn học phần → *Tải file mẫu* (Word BM04) → điền → *Kiểm tra file* → *Lưu ma trận* (Áp dụng ngay hoặc Lưu nháp).
3. Giảng viên vào **Học phần** xem mã chương / mã CĐR, **Ngân hàng câu hỏi** import câu hỏi theo đúng các mã đó.
4. Giảng viên vào **Ma trận đề** xem ô nào còn thiếu câu, rồi **Sinh đề thi** từ ma trận đang áp dụng.

File ma trận là **file Word (`.docx` hoặc `.doc`, ≤ 2 MB) theo mẫu BM04 "MA TRẬN ĐỀ THI – TRẮC NGHIỆM TRÊN MÁY TÍNH"** của khoa (`templates/file_mau_ma_tran.docx`; nút *Tải file mẫu* điền sẵn Môn học và các CĐR của học phần):
- Thông tin chung: `Môn học`, `Số lượng câu hỏi: … câu`*, `Thời gian: … phút`*, `Ngành/Mã lớp`. Tên ma trận tự đặt (`Ma trận <mã HP> – <số câu> câu – <phút> phút`), dạng câu hỏi là Nhiều lựa chọn. Môn học khác học phần đang chọn thì có cảnh báo.
- Bảng: `STT | Mã CĐR* | Nội dung chuẩn đầu ra (CĐR) | Dễ | TB | Khó | Tổng cộng` (tiêu đề 2 tầng và dòng đánh số 1-2-3 như mẫu gốc), cuối bảng là dòng `Tổng cộng`. Dòng CĐR để trống cả Dễ / TB / Khó được bỏ qua.
- **Mã CĐR theo mẫu của khoa: chữ cái in hoa `A`, `B`, `C`, …** (sau `Z` là `AA`, `AB`, …; `lib/outcome-code.js`). CĐR mới tạo khi import ma trận hoặc import câu hỏi phải đúng dạng này; mã viết thường được đổi sang in hoa. Dữ liệu cũ dạng `CTDL_CDR01` được **server tự đổi khi khởi động** sang chữ cái chưa dùng tiếp theo (A, B, C… theo thứ tự hiển thị trong từng học phần; mã đã là chữ cái giữ nguyên). File `migrations/2026-12-15_ma-cdr-chu-cai.sql` chỉ để chạy tay nếu cần; dữ liệu mẫu `seed.sql` đã dùng A, B, C.
- **Ma trận tính theo CĐR, đúng mẫu BM04** (chương × CĐR là nhiều – nhiều): ô "CĐR B – Dễ 5" lấy 5 câu dễ thuộc CĐR B **ở bất kỳ chương nào** của B. Mỗi CĐR một dòng (lặp CĐR → lỗi). Số câu khả dụng, kiểm tra đủ câu, chọn câu khi sinh đề, đổi câu, lưu đề và chi tiết ma trận đều cộng mọi chương của CĐR; đề in ghi chương thật của từng câu. Cấu trúc CSDL giữ nguyên: ô vẫn lưu vào một liên kết chương × CĐR của CĐR đó (`chi_tiet_ma_tran.ma_lien_ket_chuong_cdr`), hệ thống hiểu ô theo CĐR của liên kết.
- CĐR chưa thuộc chương nào (hoặc CĐR mới) được tạm gắn vào chương **"Chưa phân chương"** (`<MÃ HP>_CHUNG`, tạo tự động, có cảnh báo khi import). Giảng viên import câu hỏi có `ma_chuong` cho CĐR đó thì câu hỏi vẫn được tính vào ô. Cột "Mã chương" trong file Word vẫn nhận nếu muốn gắn CĐR mới vào chương cụ thể.
- Lỗi trong bảng được báo theo **STT** của dòng (dòng tổng ghi "Tổng cộng").
- Đọc file Word không cần thư viện mới: `.docx` (ZIP) và `.doc` (Word 97–2003) đều mở bằng CFB có sẵn trong gói `xlsx` (`lib/word-matrix.js`).
- Lỗi được báo theo dòng và cột: số câu không phải số nguyên không âm, cột/dòng Tổng cộng không khớp, tổng các ô ≠ số lượng câu hỏi, trùng tổ hợp chương × CĐR, chương / CĐR / học phần ngừng hoạt động. Còn lỗi thì không lưu gì.
- Tải file ma trận đã lưu (nút *Tải file ma trận*) vẫn xuất `.xlsx` để xem / in.
- Trạng thái: `NHAP` (giảng viên chưa thấy) → `DANG_SU_DUNG` (đang áp dụng) → `DA_LUU_TRU`. Ma trận đã có đề không xoá và không đưa về nháp được, chỉ lưu trữ.
- Cột mới `ma_tran_de.nganh_ma_lop` được server tự thêm khi khởi động (hoặc chạy `migrations/2026-11-30_ma-tran-do-quan-tri-import.sql`).
- Kiểm thử expected–actual cho phần đọc / đối chiếu file (không cần MySQL): `node tests/matrix-import.test.js`.

## 10. Một luồng duy nhất: quản trị viên import ma trận → giảng viên sinh đề
- Không còn tách "Đề thi / Bài kiểm tra" và không còn "Sinh đề nhanh theo ngân hàng" (ma trận tự động `TU_DONG`). Mọi đề đều sinh từ ma trận do quản trị viên import theo mẫu Word của khoa.
- **Import ngân hàng câu hỏi (CSV / Excel, mỗi dạng một file mẫu) — chương × CĐR là quan hệ nhiều – nhiều** (`chuong_chuan_dau_ra`); câu hỏi gắn vào một cặp chương × CĐR (`ma_lien_ket_chuong_cdr`):
  - `ma_chuan_dau_ra` và **`ma_chuong` đều bắt buộc** (một CĐR có thể thuộc nhiều chương nên không suy ra chương từ CĐR).
  - Chương và CĐR đều đã có nhưng chưa liên kết → **tự liên kết khi nhập**; bước xem trước ghi rõ "Tự liên kết chương X với CĐR Y (CĐR này hiện thuộc …)" và thông báo tổng số liên kết sẽ tạo, giảng viên không phải sang trang Học phần. Chương / CĐR chưa có → tạo mới kèm liên kết (`ten_chuong`, `noi_dung_chuan_dau_ra` tùy chọn).
  - Các kiểm tra khác giữ nguyên (cột bắt buộc, đáp án, trùng mã, trùng nội dung, báo lỗi theo dòng).
- **Sinh đề** (`/sinhde.html`): giảng viên chọn ma trận đang áp dụng của học phần mình phụ trách → nhập tên đề (VD: Thi kết thúc học phần) → số mã đề → *Sinh đề* → xem trước / đổi câu / sinh lại → *Duyệt và lưu*. Chưa có ma trận thì trang báo chờ quản trị viên import. Trang *Ma trận đề* có nút *Sinh đề từ ma trận này* (mở `/sinhde.html?matrixId=`).
- Tên đề (`de_thi.ten_de_thi`) bắt buộc khi duyệt và lưu; các mã đề lưu cùng lúc dùng chung tên. Trang *Đề đã duyệt* lọc theo học phần, ma trận, trạng thái.
- Cấu trúc CSDL giữ nguyên: cột `ma_tran_de.nguon`, `ma_tran_de.muc_dich` vẫn còn nhưng luồng hiện tại không dùng; ma trận tự động cũ (nếu có) không còn hiện ở danh sách và không sinh đề mới được, đề cũ đã sinh từ chúng vẫn xem / in được.

- **Trang chi tiết học phần** (`/hocphan-chitiet.html?id=`, API `GET /api/hocphan/:id/chi-tiet`): bấm vào thẻ học phần ở trang Học phần để mở. Gồm thông tin chung, số chương / CĐR / câu hỏi / ma trận / đề đã duyệt, bảng CĐR và bảng chương kèm số câu Dễ · TB · Khó, phân bố câu hỏi theo mức độ và dạng, ma trận đang áp dụng (nút Sinh đề) và đề đã duyệt gần đây. Trang Học phần bỏ nút Import câu hỏi và tab "Liên kết chương – CĐR".

- **Sinh đề theo cách "1 đề gốc + các mã đề hoán vị"** (`lib/exam-picker.js → generateBaseAndVariants`):
  - **Đề gốc**: chọn 1 bộ câu theo ma trận (ưu tiên câu ít dùng nếu bật), xếp theo thứ tự ô ma trận (CĐR → mức độ), phương án giữ nguyên A-B-C-D. Lưu với mã `GOC_01`, `GOC_02`… (mỗi lần sinh một đề gốc).
  - **Mã đề** (`PHIEN_BAN_xx`): cùng đúng bộ câu của đề gốc, chỉ hoán vị thứ tự câu và/hoặc phương án (phải bật ít nhất một kiểu trộn). Bảo đảm không có 2 bản trùng thứ tự và đáp án theo vị trí giữa mọi cặp bản khác nhau ≥ 70% (thử lại tối đa 300 lần/mã đề).
  - Đổi câu ở bản xem trước: đổi đồng thời ở đề gốc và mọi mã đề. Khi lưu, server kiểm tra mọi mã đề cùng bộ câu với đề gốc; số lần sử dụng của câu +1 một lần cho cả đợt.
  - Kiểm thử: `tests/exam-picker.test.js` (cùng bộ câu, không trùng thứ tự, khác đáp án ≥ 70%, tái lập theo seed).
  - **Thống kê câu trùng** (khung "Thống kê câu trùng" ở bản xem trước, API trả kèm `reuse` khi sinh, `POST /api/sinhde/reuse` khi đổi câu): số câu của đề gốc đã từng ra ở các đề đã duyệt / lưu trữ trước đó, câu mới, tỉ lệ trùng; trùng theo từng đợt đề (tên đề, thời điểm duyệt, các mã đề); trùng theo CĐR × mức độ; mỗi câu trùng có nhãn "Đã ra đề N lần". Một đợt = đề gốc + các mã đề của một lần lưu, câu chỉ tính 1 lần mỗi đợt.

## 11. Đối chiếu phiếu hướng dẫn (đề tài 07)
| Phiếu | Cách hệ thống đáp ứng |
|---|---|
| UC01 Đăng nhập, 8.1 | Đăng nhập, băm mật khẩu `scrypt`, phân quyền ADMIN / GIANG_VIEN kiểm tra ở server |
| UC02 Import, 4.1, 8.2 | CSV/XLSX, kiểm tra cột, dữ liệu bắt buộc, đáp án A/B/C/D, trùng mã, trùng nội dung, báo lỗi theo dòng. **Mã câu hỏi để trống thì tự sinh** `<MÃ HP>-Q0001…`; bắt buộc mã chương + mã CĐR, tự liên kết chương – CĐR |
| UC03 Xem / lọc, 8.3 | Lọc theo học phần, chương, mức độ, CĐR, trạng thái; chỉ câu `HOAT_DONG` được dùng để sinh đề |
| UC04 Tạo ma trận, 8.4 | Quản trị viên import ma trận của khoa từ file Word mẫu BM04 (.docx / .doc); tổng hàng / cột / tổng số câu được kiểm tra khi import |
| UC05 Kiểm tra đáp ứng, 4.3 | Mỗi ô so số câu cần với số câu khả dụng; ô thiếu thì báo và **không cho sinh** |
| UC06 Sinh đề, 4.4, 8.5 | `lib/exam-picker.js`: lọc ứng viên theo ô, ưu tiên câu chưa dùng trong đợt → câu ít dùng → ngẫu nhiên có **seed**; kiểm tra lại đề với ma trận trước khi trả và trước khi lưu |
| UC07 Xem trước / sinh lại | Xem từng mã đề, đổi từng câu, sinh lại toàn bộ |
| UC08 Duyệt đề, 4.5 | *Duyệt và lưu* = cố định đề + snapshot + thời điểm duyệt |
| UC09 Nhiều mã đề | Tối đa 20 mã đề cùng một ma trận, lưu thứ tự câu và thứ tự phương án từng mã |
| UC10 Xuất | In đề, in đáp án (lưu PDF từ trình duyệt), **tải ma trận .xlsx** của đề ngay trong chi tiết đề |
| UC11 Thống kê | `so_lan_su_dung`, thống kê quản trị |

**Cách kết hợp CĐR (mục 4.3):** mỗi ô ma trận là một tổ hợp *chủ đề (chương) × KQHT/CĐR × mức độ (× dạng câu hỏi)*. CĐR là ràng buộc **bắt buộc** của ô (không phải ưu tiên mềm): câu chỉ được chọn cho ô khi khớp cả chương, CĐR và mức độ.

**Tiêu chí ưu tiên câu ít dùng (mục 4.4):** trong một ô, xếp theo (1) số lần đã xuất hiện ở các mã đề cùng đợt, (2) `so_lan_su_dung` tăng dần, (3) số ngẫu nhiên từ bộ sinh có seed, (4) mã câu — nên các câu cùng mức ưu tiên được chọn ngẫu nhiên nhưng tái lập được.

**Seed (mục 4.4, 13):** trang Sinh đề → *Tùy chọn trộn đề* → ô *Seed*. Cùng seed + cùng ngân hàng → cùng bộ đề, cùng thứ tự câu và phương án. Để trống thì hệ thống tạo seed ngẫu nhiên và hiện lại ở phần xem trước. API: `POST /api/sinhde/generate { ..., seed }`.

**Mã câu hỏi:** duy nhất trong từng học phần (`UNIQUE (ma_hoc_phan, ma_cau_hoi_code)`), vì mỗi giảng viên quản lý ngân hàng của học phần mình; mã tự sinh có tiền tố mã học phần nên cũng không trùng giữa các học phần khác mã.

**Kiểm thử expected–actual (mục 10):** `npm test` chạy
- `tests/matrix-import.test.js` — đọc file ma trận, đối chiếu danh mục, chia số câu tự động (24 ca);
- `tests/exam-picker.test.js` — thuật toán sinh đề: đủ dữ liệu, không trùng câu (200 seed), đúng phân bố từng ô, cùng seed tái lập, sinh lại vẫn đúng, nhiều mã đề cùng blueprint, ô thiếu câu, ưu tiên câu ít dùng, đảo phương án, kiểm tra lại trước khi lưu, quy tắc `usage_count` (10 ca).
