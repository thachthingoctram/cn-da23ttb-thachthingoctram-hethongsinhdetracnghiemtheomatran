/* lib/matrix-file.js — Đọc / tạo file ma trận đề thi

   Quản trị viên import ma trận bằng file Word (.docx / .doc) theo mẫu BM04 của khoa
   "MA TRẬN ĐỀ THI – TRẮC NGHIỆM TRÊN MÁY TÍNH" (đọc bảng bằng lib/word-matrix.js):

       Môn học: ……              Thời gian: …… phút
       Số lượng câu hỏi: …… câu
       Ngành/Mã lớp: ……
       STT | Mã CĐR | Nội dung chuẩn đầu ra (CĐR) | Dễ | TB | Khó | Tổng cộng
       ...
           |        | Tổng cộng                   | .. | .. | ..  | ..

   Bảng Word được chuyển thành lưới hàng × cột rồi đọc chung với bố cục bảng tính dưới đây
   (bảng tính chỉ còn dùng để XUẤT ma trận ra file):

       MA TRẬN ĐỀ THI
       TRẮC NGHIỆM TRÊN MÁY TÍNH
       Mã học phần:        | LTW
       Môn học:            | Lập trình Web          (chỉ để đọc, không bắt buộc)
       Tên ma trận:        | Kiểm tra giữa kỳ
       Số lượng câu hỏi:   | 10
       Thời gian (phút):   | 30
       Ngành/Mã lớp:       | DA22TTA                (không bắt buộc)
       Dạng câu hỏi:       | Nhiều lựa chọn         (bỏ trống = Nhiều lựa chọn)

       STT | Mã chương | Tên chương | Mã CĐR | Nội dung chuẩn đầu ra (CĐR) | Dễ | TB | Khó | Tổng cộng
       1   | CH01      | ...        | A      | ...                         | 2  | 1  | 0   | 3
       ...
           |           |            |        | Tổng cộng                   | .. | .. | ..  | ..

   Mẫu gốc của khoa (chỉ có cột Mã CĐR, tiêu đề hai tầng Dễ / TB / Khó) cũng đọc được.
   Mỗi dòng của bảng là một tổ hợp Chương (chủ đề) × CĐR; ba cột Dễ / TB / Khó là số câu
   yêu cầu cho từng mức độ. Hàm ở đây chỉ đọc và kiểm tra định dạng; việc đối chiếu
   với danh mục trong CSDL nằm ở routes/admin-matran.js.
*/
const XLSX = require("xlsx");
const wordMatrix = require("./word-matrix");

const LEVELS = ["DE", "TRUNG_BINH", "KHO"];
const LEVEL_LABEL = { DE: "Dễ", TRUNG_BINH: "TB", KHO: "Khó" };
const TYPES = ["NHIEU_LUA_CHON", "DUNG_SAI", "GHEP_HOP", "DIEN_KHUYET"];
const TYPE_LABEL = {
    NHIEU_LUA_CHON: "Nhiều lựa chọn",
    DUNG_SAI: "Đúng / Sai",
    GHEP_HOP: "Ghép hợp",
    DIEN_KHUYET: "Điền khuyết",
};
const MAX_ROWS = 500;

/* Bỏ dấu, chữ thường, gộp khoảng trắng, bỏ dấu ":" cuối — để so khớp nhãn */
function norm(value) {
    return String(value ?? "")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .replace(/[:：]\s*$/, "")
        .trim();
}
const text = (v) => String(v ?? "").trim();

/* Nhãn ở cột đầu của phần thông tin chung -> khoá */
function infoKey(label) {
    const n = norm(label);
    if (!n) return null;
    if (n.startsWith("ma hoc phan")) return "courseCode";
    if (n.startsWith("mon hoc") || n.startsWith("ten hoc phan"))
        return "courseName";
    if (n.startsWith("ten ma tran") || n.startsWith("ten de"))
        return "name";
    if (n.startsWith("so luong cau") || n.startsWith("tong so cau"))
        return "totalQuestions";
    if (n.startsWith("thoi gian")) return "durationMinutes";
    if (n.startsWith("nganh") || n.startsWith("ma lop")) return "classCode";
    if (n.startsWith("dang cau hoi")) return "questionType";
    return null;
}

/* Tách một ô có nhiều mục "Nhãn: giá trị" thành nhiều ô, VD:
   "Số lượng câu hỏi: 50 câu Thời gian: 60 phút" -> ["Số lượng câu hỏi: 50 câu", "Thời gian: 60 phút"] */
const INFO_LABEL_RE =
    /(mã học phần|môn học|tên học phần|tên ma trận|tên đề|số lượng câu(?: hỏi)?|tổng số câu|thời gian(?: làm bài)?(?: \(phút\))?|ngành\s*\/\s*mã lớp|ngành|mã lớp|dạng câu hỏi)\s*[:：]/giu;
function splitInfoCell(cell) {
    if (typeof cell !== "string") return [cell];
    const starts = [];
    for (const m of cell.normalize("NFC").matchAll(INFO_LABEL_RE)) starts.push(m.index);
    if (starts.length < 2) return [cell];
    const t = cell.normalize("NFC");
    const parts = [];
    if (t.slice(0, starts[0]).trim()) parts.push(t.slice(0, starts[0]).trim());
    starts.forEach((st, k) => parts.push(t.slice(st, starts[k + 1] ?? t.length).trim()));
    return parts;
}

/* Tiêu đề cột của bảng -> khoá */
function columnKey(header) {
    const n = norm(header);
    if (!n) return null;
    if (n === "stt") return "stt";
    if (n.startsWith("ma chuong") || n.startsWith("ma chu de"))
        return "chapterCode";
    if (n.startsWith("ten chuong") || n.startsWith("ten chu de") || n === "chuong" || n === "chu de")
        return "chapterName";
    if (n.startsWith("ma cdr") || n.startsWith("ma chuan dau ra") || n.startsWith("ma kqht"))
        return "outcomeCode";
    if (n.startsWith("noi dung")) return "outcomeContent";
    if (n === "de" || n.startsWith("de ") || n.startsWith("de(")) return "DE";
    if (n === "tb" || n.startsWith("trung binh") || n.startsWith("tb ")) return "TRUNG_BINH";
    if (n === "kho" || n.startsWith("kho ") || n.startsWith("kho(")) return "KHO";
    if (n.startsWith("tong")) return "rowTotal";
    return null;
}

function parseType(value) {
    const raw = text(value);
    if (!raw) return "NHIEU_LUA_CHON";
    const up = raw.toUpperCase();
    if (TYPES.includes(up)) return up;
    const n = norm(raw);
    if (n.startsWith("nhieu lua chon") || n.startsWith("trac nghiem") || n === "mcq")
        return "NHIEU_LUA_CHON";
    if (n.startsWith("dung") ) return "DUNG_SAI";
    if (n.startsWith("ghep")) return "GHEP_HOP";
    if (n.startsWith("dien")) return "DIEN_KHUYET";
    return null;
}

/* Số nguyên không âm; ô trống = 0. Trả về null nếu không hợp lệ */
function parseCount(value) {
    if (value === "" || value == null) return 0;
    if (typeof value === "number")
        return Number.isInteger(value) && value >= 0 ? value : null;
    const s = text(value);
    if (!s) return 0;
    if (!/^\d+$/.test(s)) return null;
    return Number(s);
}

function parsePositive(value) {
    if (typeof value === "number")
        return Number.isInteger(value) && value > 0 ? value : null;
    const m = text(value).match(/^(\d+)\s*(cau|câu|phut|phút)?$/i);
    if (!m) return null;
    const n = Number(m[1]);
    return n > 0 ? n : null;
}

/* Đọc buffer thành mảng các dòng (mảng ô) của sheet đầu tiên có bảng ma trận */
function readGrid(buffer, filename) {
    const ext = String(filename || "").toLowerCase().split(".").pop();
    if (ext === "docx" || ext === "doc") return wordMatrix.readWordGrid(buffer, ext);
    let workbook;
    if (ext === "csv") {
        const content = buffer.toString("utf8").replace(/^﻿/, "");
        workbook = XLSX.read(content, { type: "string", raw: true });
    } else {
        workbook = XLSX.read(buffer, { type: "buffer", cellDates: false });
    }
    // Ô công thức (cột/dòng Tổng cộng của file mẫu) luôn khớp trong Excel;
    // bỏ qua giá trị lưu sẵn để không báo lỗi vì file chưa được tính lại.
    workbook.SheetNames.forEach((name) => {
        const ws = workbook.Sheets[name];
        Object.keys(ws).forEach((addr) => {
            if (addr[0] !== "!" && ws[addr] && ws[addr].f) ws[addr] = { t: "s", v: "" };
        });
    });
    const grids = workbook.SheetNames.map((name) =>
        XLSX.utils.sheet_to_json(workbook.Sheets[name], {
            header: 1,
            defval: "",
            raw: true,
            blankrows: true,
        }),
    );
    // Ưu tiên sheet có dòng tiêu đề chứa "Mã CĐR"
    return (
        grids.find((g) =>
            g.some((row) => row.some((c) => columnKey(c) === "outcomeCode")),
        ) ||
        grids[0] ||
        []
    );
}

/* Kết quả: { info, rows, errors }
   - errors: [{ row, column, message }]
     File Word: row là số STT của dòng trong bảng ma trận ("Tổng cộng" với dòng tổng, null với
     phần thông tin chung). Bảng tính: row là số dòng, bắt đầu từ 1.
   - rows:   [{ rowNo, stt, chapterCode, chapterName, outcomeCode, outcomeContent, counts, rowTotal }] */
function parseMatrixFile(buffer, filename) {
    const errors = [];
    const add = (row, column, message) => errors.push({ row, column, message });
    let grid;
    const isWord = ["doc", "docx"].includes(String(filename || "").toLowerCase().split(".").pop());
    try {
        grid = readGrid(buffer, filename);
    } catch (err) {
        return {
            info: {},
            rows: [],
            errors: [
                {
                    row: null,
                    column: null,
                    message: `Không đọc được file Word (${err.message}). Hãy dùng file .docx hoặc .doc theo đúng mẫu ma trận đề thi.`,
                },
            ],
        };
    }

    // 1. Tìm dòng tiêu đề bảng
    const headerIndex = grid.findIndex((row) =>
        row.some((c) => columnKey(c) === "outcomeCode"),
    );
    if (headerIndex < 0) {
        add(null, null, 'Không tìm thấy bảng ma trận: thiếu dòng tiêu đề có cột "Mã CĐR". Hãy tải file mẫu và điền theo mẫu.');
        return { info: {}, rows: [], errors };
    }

    // 2. Thông tin chung nằm phía trên bảng
    const raw = {};
    const infoRow = {};
    for (let i = 0; i < headerIndex; i++) {
        // Nhiều mục trên cùng một dòng ("Số lượng câu hỏi: 50 câu   Thời gian: 60 phút") -> tách từng mục
        const row = (grid[i] || []).flatMap(splitInfoCell);
        // Nhãn có thể nằm ở bất kỳ ô nào; giá trị là ô có dữ liệu đầu tiên bên phải nhãn
        for (let c = 0; c < row.length; c++) {
            const key = infoKey(row[c]);
            if (!key || key in raw) continue;
            let value = "";
            // Trường hợp "Số lượng câu hỏi: 10" trong cùng một ô
            const inline = String(row[c]).split(/[:：]/);
            if (inline.length > 1 && text(inline.slice(1).join(":")))
                value = text(inline.slice(1).join(":"));
            // Mẫu Word để sẵn đơn vị: "Số lượng câu hỏi: …… câu" chưa điền thì chỉ còn "câu"
            if (["cau", "phut"].includes(norm(value))) value = "";
            // Ô ngay bên phải; bỏ qua đơn vị "câu" / "phút" khi ô giá trị để trống
            for (let k = c + 1; !value && k < row.length; k++) {
                if (text(row[k]) === "") continue;
                if (["cau", "phut"].includes(norm(row[k])) || infoKey(row[k])) break;
                value = row[k];
            }
            raw[key] = value;
            infoRow[key] = isWord ? null : i + 1;
        }
    }

    const info = {
        courseCode: text(raw.courseCode),
        courseName: text(raw.courseName),
        name: text(raw.name),
        classCode: text(raw.classCode),
        totalQuestions: null,
        durationMinutes: null,
        questionType: "NHIEU_LUA_CHON",
    };
    // Mã học phần và tên ma trận có thể bỏ trống: học phần chọn khi import, tên tự đặt
    if (info.name.length > 255)
        add(infoRow.name, "Tên ma trận", "Tên ma trận tối đa 255 ký tự.");
    if (info.classCode.length > 255)
        add(infoRow.classCode, "Ngành/Mã lớp", "Ngành/Mã lớp tối đa 255 ký tự.");

    info.totalQuestions = parsePositive(raw.totalQuestions);
    if (info.totalQuestions == null)
        add(
            infoRow.totalQuestions || null,
            "Số lượng câu hỏi",
            raw.totalQuestions == null || text(raw.totalQuestions) === ""
                ? "Thiếu số lượng câu hỏi."
                : `Số lượng câu hỏi "${text(raw.totalQuestions)}" phải là số nguyên lớn hơn 0.`,
        );
    info.durationMinutes = parsePositive(raw.durationMinutes);
    if (info.durationMinutes == null)
        add(
            infoRow.durationMinutes || null,
            "Thời gian",
            raw.durationMinutes == null || text(raw.durationMinutes) === ""
                ? "Thiếu thời gian làm bài (phút)."
                : `Thời gian "${text(raw.durationMinutes)}" phải là số phút nguyên lớn hơn 0.`,
        );
    const type = parseType(raw.questionType);
    if (!type)
        add(
            infoRow.questionType,
            "Dạng câu hỏi",
            `Dạng câu hỏi "${text(raw.questionType)}" không hợp lệ (Nhiều lựa chọn, Đúng / Sai, Ghép hợp, Điền khuyết).`,
        );
    else info.questionType = type;

    // 3. Cột của bảng
    const header = grid[headerIndex];
    const cols = {};
    header.forEach((h, idx) => {
        const key = columnKey(h);
        if (key && !(key in cols)) cols[key] = idx;
    });
    // Mẫu gốc có tiêu đề 2 tầng ("Số lượng câu hỏi TN và Mức trí năng" / "Dễ TB Khó"):
    // tìm thêm ở 2 dòng ngay dưới tiêu đề
    let dataStart = headerIndex + 1;
    for (let extra = 1; extra <= 2; extra++) {
        const sub = grid[headerIndex + extra] || [];
        let found = false;
        sub.forEach((h, idx) => {
            const key = columnKey(h);
            if (key && LEVELS.concat("rowTotal").includes(key) && !(key in cols)) {
                cols[key] = idx;
                found = true;
            }
        });
        // Dòng đánh số cột "1 2 3" ngay dưới tiêu đề mức độ
        const isNumbering =
            sub.length &&
            LEVELS.every((l) => cols[l] != null) &&
            LEVELS.every((l, i) => text(sub[cols[l]]) === String(i + 1)) &&
            !text(sub[cols.outcomeCode]);
        if (found || isNumbering) dataStart = headerIndex + extra + 1;
        else break;
    }
    // Cột Mã chương không bắt buộc (mẫu của khoa chỉ có CĐR): khi trống, hệ thống
    // dùng chương duy nhất đang liên kết với CĐR đó
    const missingCols = [
        ["outcomeCode", "Mã CĐR"],
        ["DE", "Dễ"],
        ["TRUNG_BINH", "TB"],
        ["KHO", "Khó"],
    ].filter(([k]) => cols[k] == null);
    if (missingCols.length) {
        add(
            isWord ? null : headerIndex + 1,
            null,
            `Bảng ma trận thiếu cột: ${missingCols.map(([, l]) => l).join(", ")}.`,
        );
        return { info, rows: [], errors };
    }

    // 4. Các dòng dữ liệu
    const rows = [];
    let footer = null;
    for (let i = dataStart; i < grid.length; i++) {
        const row = grid[i] || [];
        const cell = (k) => (cols[k] == null ? "" : row[cols[k]]);
        // File Word: gọi dòng theo STT (dòng thứ mấy của bảng nếu STT trống)
        const sttText = text(cols.stt == null ? "" : row[cols.stt]);
        const rowNo = !isWord ? i + 1 : /^\d+$/.test(sttText) ? Number(sttText) : i - dataStart + 1;
        const chapterCode = text(cell("chapterCode"));
        const outcomeCode = text(cell("outcomeCode"));
        const isTotalRow = row.some((c) => norm(c) === "tong cong");
        if (isTotalRow && !chapterCode && !outcomeCode) {
            footer = { rowNo: isWord ? "Tổng cộng" : rowNo, values: {} };
            LEVELS.concat("rowTotal").forEach((k) => {
                if (cols[k] != null) footer.values[k] = row[cols[k]];
            });
            break; // phía dưới dòng Tổng cộng là phần ký tên
        }
        const counts = {};
        LEVELS.forEach((l) => (counts[l] = cell(l)));
        const anyCount = LEVELS.some((l) => text(counts[l]) !== "" && parseCount(counts[l]) !== 0);
        if (!chapterCode && !outcomeCode && !anyCount && !text(cell("chapterName")) && !text(cell("outcomeContent")))
            continue; // dòng trống
        // Dòng CĐR của mẫu không phân câu nào (Dễ / TB / Khó trống hoặc 0): CĐR này không ra đề, bỏ qua
        if (!anyCount && (outcomeCode || chapterCode)) continue;
        if (rows.length >= MAX_ROWS) {
            add(rowNo, null, `Bảng ma trận tối đa ${MAX_ROWS} dòng.`);
            break;
        }

        const item = {
            rowNo,
            stt: text(cell("stt")),
            chapterCode,
            chapterName: text(cell("chapterName")),
            outcomeCode,
            outcomeContent: text(cell("outcomeContent")),
            counts: { DE: 0, TRUNG_BINH: 0, KHO: 0 },
            rowTotal: 0,
            valid: true,
        };
        const bad = (column, message) => {
            item.valid = false;
            add(rowNo, column, message);
        };
        if (chapterCode.length > 50) bad("Mã chương", "Mã chương tối đa 50 ký tự.");
        if (!outcomeCode) bad("Mã CĐR", "Thiếu mã CĐR.");
        else if (outcomeCode.length > 50) bad("Mã CĐR", "Mã CĐR tối đa 50 ký tự.");
        if (item.chapterName.length > 255) bad("Tên chương", "Tên chương tối đa 255 ký tự.");

        LEVELS.forEach((l) => {
            const n = parseCount(counts[l]);
            if (n == null)
                bad(
                    LEVEL_LABEL[l],
                    `Số câu "${text(counts[l])}" phải là số nguyên không âm.`,
                );
            else item.counts[l] = n;
        });
        item.rowTotal = LEVELS.reduce((s, l) => s + item.counts[l], 0);
        if (cols.rowTotal != null && text(cell("rowTotal")) !== "") {
            const declared = parseCount(cell("rowTotal"));
            if (declared == null)
                bad("Tổng cộng", `Tổng cộng "${text(cell("rowTotal"))}" không phải số nguyên không âm.`);
            else if (item.valid && declared !== item.rowTotal)
                bad(
                    "Tổng cộng",
                    `Tổng cộng của dòng ghi ${declared} nhưng Dễ + TB + Khó = ${item.rowTotal}.`,
                );
        }
        rows.push(item);
    }

    if (!rows.length)
        add(isWord ? null : dataStart + 1, null, "Bảng ma trận chưa có dòng nào (hãy điền số câu Dễ / TB / Khó cho các CĐR).");

    // 5. Trùng tổ hợp chương × CĐR
    const seen = new Map();
    rows.forEach((r) => {
        if (!r.outcomeCode) return;
        const key = `${r.chapterCode.toUpperCase()}|${r.outcomeCode.toUpperCase()}`;
        if (seen.has(key)) {
            r.valid = false;
            add(
                r.rowNo,
                "Mã chương / Mã CĐR",
                r.chapterCode
                    ? `Trùng tổ hợp chương ${r.chapterCode} – CĐR ${r.outcomeCode} với dòng ${seen.get(key)}.`
                    : `CĐR ${r.outcomeCode} bị lặp với dòng ${seen.get(key)}.`,
            );
        } else seen.set(key, r.rowNo);
    });

    // 6. Tổng hàng / tổng cột / tổng số câu
    const levelSums = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
    rows.forEach((r) => LEVELS.forEach((l) => (levelSums[l] += r.counts[l])));
    const sum = LEVELS.reduce((s, l) => s + levelSums[l], 0);
    if (footer) {
        LEVELS.forEach((l) => {
            const v = footer.values[l];
            if (v == null || text(v) === "") return;
            const n = parseCount(v);
            if (n == null || n !== levelSums[l])
                add(
                    footer.rowNo,
                    LEVEL_LABEL[l],
                    `Dòng Tổng cộng ghi ${text(v)} câu mức ${LEVEL_LABEL[l]} nhưng cộng các ô được ${levelSums[l]}.`,
                );
        });
        const ft = footer.values.rowTotal;
        if (ft != null && text(ft) !== "") {
            const n = parseCount(ft);
            if (n == null || n !== sum)
                add(footer.rowNo, "Tổng cộng", `Dòng Tổng cộng ghi ${text(ft)} câu nhưng cộng các ô được ${sum}.`);
        }
    }
    if (rows.length && sum === 0)
        add(null, null, "Mọi ô của ma trận đều bằng 0.");
    if (info.totalQuestions != null && rows.length && sum !== info.totalQuestions)
        add(
            infoRow.totalQuestions || null,
            "Số lượng câu hỏi",
            `Tổng số câu trong các ô (${sum}) phải bằng số lượng câu hỏi của đề (${info.totalQuestions}).`,
        );

    return { info, rows, errors, levelSums, sum };
}

/* ---------------- Tạo file ---------------- */
const NUMBER_FMT = "0";

function sheetFromRows(aoa, widths, merges) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = widths.map((wch) => ({ wch }));
    if (merges) ws["!merges"] = merges;
    return ws;
}

const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/* Lưới AOA của một ma trận: dùng cho cả file mẫu và file xuất */
function matrixAoa(info, rows) {
    const aoa = [
        ["MA TRẬN ĐỀ THI"],
        ["TRẮC NGHIỆM TRÊN MÁY TÍNH"],
        [],
        ["Mã học phần:", info.courseCode || ""],
        ["Môn học:", info.courseName || ""],
        ["Tên ma trận:", info.name || ""],
        ["Số lượng câu hỏi:", info.totalQuestions ?? "", "câu"],
        ["Thời gian (phút):", info.durationMinutes ?? "", "phút"],
        ["Ngành/Mã lớp:", info.classCode || ""],
        ["Dạng câu hỏi:", TYPE_LABEL[info.questionType] || (info.questionType === "" ? "Tất cả các dạng" : TYPE_LABEL.NHIEU_LUA_CHON)],
        [],
        ["STT", "Mã chương", "Tên chương", "Mã CĐR", "Nội dung chuẩn đầu ra (CĐR)", "Dễ", "TB", "Khó", "Tổng cộng"],
    ];
    const first = aoa.length + 1; // dòng Excel của dòng dữ liệu đầu tiên
    rows.forEach((r, i) => {
        const excelRow = first + i;
        aoa.push([
            i + 1,
            r.chapterCode,
            r.chapterName,
            r.outcomeCode,
            r.outcomeContent,
            r.counts.DE,
            r.counts.TRUNG_BINH,
            r.counts.KHO,
            { f: `SUM(F${excelRow}:H${excelRow})`, v: num(r.counts.DE) + num(r.counts.TRUNG_BINH) + num(r.counts.KHO) },
        ]);
    });
    const last = first + rows.length - 1;
    const total = (keys) => rows.reduce((s, r) => s + keys.reduce((t, k) => t + num(r.counts[k]), 0), 0);
    const sumCol = (c, keys) => (rows.length ? { f: `SUM(${c}${first}:${c}${last})`, v: total(keys) } : 0);
    aoa.push(["", "", "", "", "Tổng cộng", sumCol("F", ["DE"]), sumCol("G", ["TRUNG_BINH"]), sumCol("H", ["KHO"]), sumCol("I", LEVELS)]);
    aoa.push([]);
    aoa.push(["", "KHOA …", "", "", "", "BỘ MÔN"]);
    return aoa;
}

function matrixSheet(info, rows) {
    const aoa = matrixAoa(info, rows);
    const ws = sheetFromRows(aoa, [6, 12, 28, 10, 50, 7, 7, 7, 10], [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 8 } },
        { s: { r: 1, c: 0 }, e: { r: 1, c: 8 } },
    ]);
    // Công thức cần giá trị cache để file CSV/xem nhanh vẫn hiện số
    Object.keys(ws).forEach((addr) => {
        if (ws[addr] && ws[addr].f) {
            ws[addr].t = "n";
            ws[addr].z = NUMBER_FMT;
        }
    });
    return ws;
}

/* Xuất một ma trận đã lưu: info + rows (counts theo mức độ) */
function buildExport(info, rows) {
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, matrixSheet(info, rows), "MaTran");
    return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}

module.exports = {
    LEVELS,
    TYPES,
    TYPE_LABEL,
    parseMatrixFile,
    buildExport,
    norm,
};
