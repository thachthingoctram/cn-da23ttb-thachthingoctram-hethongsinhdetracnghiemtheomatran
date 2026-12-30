const express = require("express");
const router = express.Router();

// Câu hỏi, học phần, liên kết trong request phải thuộc giảng viên đang đăng nhập
router.use((req, res, next) =>
    scope.guard((r) => [
        ["question", scope.idAfter(r)],
        ["course", r.query?.hoc_phan],
        ["course", r.body?.ma_hoc_phan],
        ["link", r.body?.ma_lien_ket_chuong_cdr],
    ])(req, res, next),
);
const db = require("../db");
const scope = require("../middleware/scope");
const outcomeCodeRule = require("../lib/outcome-code");
const multer = require("multer");
const XLSX = require("xlsx");

const QUESTION_TYPES = [
    "NHIEU_LUA_CHON",
    "DUNG_SAI",
    "GHEP_HOP",
    "DIEN_KHUYET",
];

const DIFFICULTIES = ["DE", "TRUNG_BINH", "KHO"];
const STATUSES = ["HOAT_DONG", "NGUNG_HOAT_DONG", "NHAP", "CHO_DUYET"];

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 5 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        if (!/\.(csv|xlsx|xls)$/i.test(file.originalname)) {
            return callback(new Error("Chỉ chấp nhận file CSV hoặc Excel."));
        }
        callback(null, true);
    },
});

function parseJson(value, fallback = null) {
    if (value == null || value === "") return fallback;
    if (typeof value === "object") return value;

    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }
}

/* ---------------- Mã câu hỏi tự sinh ----------------
   Phiếu hướng dẫn 4.1: "Mỗi câu hỏi phải có mã duy nhất hoặc được hệ thống sinh mã duy nhất".
   Bỏ trống mã (thêm thủ công hoặc import) thì hệ thống sinh: <MÃ HỌC PHẦN>-Q0001, -Q0002, ...
   Số tiếp theo = số lớn nhất đang có với cùng tiền tố trong học phần + 1 (không dùng lại số đã xoá
   nếu số đó vẫn nhỏ hơn số lớn nhất). Gọi trong transaction đã khoá dòng hoc_phan để không trùng. */
function codePrefix(courseCode) {
    const base = String(courseCode || "HP")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/đ/gi, "D")
        .toUpperCase()
        .replace(/[^A-Z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 40);
    return `${base || "HP"}-Q`;
}

async function nextQuestionCodes(connection, courseId, count) {
    if (count <= 0) return [];
    const [[course]] = await connection.query(
        "SELECT ma_hoc_phan_code FROM hoc_phan WHERE ma_hoc_phan = ?",
        [courseId],
    );
    const prefix = codePrefix(course?.ma_hoc_phan_code);
    const [rows] = await connection.query(
        "SELECT ma_cau_hoi_code FROM cau_hoi WHERE ma_hoc_phan = ? AND ma_cau_hoi_code LIKE ?",
        [courseId, `${prefix}%`],
    );
    const taken = new Set(rows.map((r) => String(r.ma_cau_hoi_code).toUpperCase()));
    let n = rows.reduce((max, r) => {
        const m = new RegExp(`^${prefix.replace(/[-]/g, "\\-")}(\\d+)$`, "i").exec(r.ma_cau_hoi_code);
        return m ? Math.max(max, Number(m[1])) : max;
    }, 0);
    const codes = [];
    while (codes.length < count) {
        n += 1;
        const code = `${prefix}${String(n).padStart(4, "0")}`;
        if (!taken.has(code)) codes.push(code);
    }
    return codes;
}

/* ---------------- Mã câu hỏi theo mẫu BM02 của trường ----------------
   [Mã CĐR][Mã loại hình][Mã mức độ]-[STT], ví dụ AI1-1, BIII2-14
     loại hình: I Nhiều lựa chọn, II Đúng – Sai, III Ghép hợp, IV Điền khuyết
     mức độ   : 1 Dễ, 2 Trung bình, 3 Khó
   Bỏ trống mã thì hệ thống sinh theo quy tắc này (STT = lớn nhất cùng tiền tố + 1). */
const BM02_TYPE = { NHIEU_LUA_CHON: "I", DUNG_SAI: "II", GHEP_HOP: "III", DIEN_KHUYET: "IV" };
const BM02_LEVEL = { DE: "1", TRUNG_BINH: "2", KHO: "3" };
const BM02_SHAPE = /^[A-Z]{1,2}(?:IV|III|II|I)[123]-\d+$/i;

function bm02Prefix(outcomeCode, type, level) {
    const o = String(outcomeCode || "").trim().toUpperCase();
    if (!/^[A-Z]{1,2}$/.test(o) || !BM02_TYPE[type] || !BM02_LEVEL[level]) return null;
    return `${o}${BM02_TYPE[type]}${BM02_LEVEL[level]}-`;
}

/* items: [{ outcomeCode, type, level }] -> mã theo BM02 (không trùng mã đã có / reserved) */
async function nextBm02Codes(connection, courseId, items, reserved = new Set()) {
    if (!items.length) return [];
    const [rows] = await connection.query(
        "SELECT ma_cau_hoi_code FROM cau_hoi WHERE ma_hoc_phan = ?",
        [courseId],
    );
    const taken = new Set([...rows.map((r) => String(r.ma_cau_hoi_code).toUpperCase()), ...[...reserved].map((c) => String(c).toUpperCase())]);
    const maxOf = new Map();
    const fallback = [];
    const codes = [];
    for (const item of items) {
        const prefix = bm02Prefix(item.outcomeCode, item.type, item.level);
        if (!prefix) {
            codes.push(null);
            fallback.push(codes.length - 1);
            continue;
        }
        if (!maxOf.has(prefix)) {
            let max = 0;
            taken.forEach((c) => {
                if (c.startsWith(prefix)) {
                    const n = Number(c.slice(prefix.length));
                    if (Number.isInteger(n)) max = Math.max(max, n);
                }
            });
            maxOf.set(prefix, max);
        }
        let n = maxOf.get(prefix);
        let code;
        do {
            n += 1;
            code = `${prefix}${n}`;
        } while (taken.has(code));
        maxOf.set(prefix, n);
        taken.add(code);
        codes.push(code);
    }
    if (fallback.length) {
        const extra = (await nextQuestionCodes(connection, courseId, fallback.length + taken.size)).filter((c) => !taken.has(c));
        fallback.forEach((i, k) => (codes[i] = extra[k]));
    }
    return codes;
}

async function outcomeCodeOfLink(connection, linkId) {
    const [[row]] = await connection.query(
        `SELECT cdr.ma_chuan_code AS code FROM chuong_chuan_dau_ra lk
           JOIN chuan_dau_ra cdr ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
          WHERE lk.ma_lien_ket = ?`,
        [linkId],
    );
    return row?.code || "";
}

function validateQuestion(body) {
    const {
        ma_cau_hoi_code,
        ma_hoc_phan,
        ma_lien_ket_chuong_cdr,
        dang_cau_hoi,
        muc_do_kho,
        noi_dung_cau_hoi,
        cac_lua_chon,
        dap_an,
        trang_thai,
    } = body;

    if (!String(ma_cau_hoi_code || "").trim()) {
        return "Vui lòng nhập mã câu hỏi.";
    }

    if (!Number.isInteger(Number(ma_hoc_phan)) || Number(ma_hoc_phan) <= 0) {
        return "Vui lòng chọn học phần.";
    }

    if (
        !Number.isInteger(Number(ma_lien_ket_chuong_cdr)) ||
        Number(ma_lien_ket_chuong_cdr) <= 0
    ) {
        return "Vui lòng chọn liên kết chương và chuẩn đầu ra.";
    }

    if (!QUESTION_TYPES.includes(dang_cau_hoi)) {
        return "Dạng câu hỏi không hợp lệ.";
    }

    if (!DIFFICULTIES.includes(muc_do_kho)) {
        return "Mức độ khó không hợp lệ.";
    }

    if (!String(noi_dung_cau_hoi || "").trim()) {
        return "Vui lòng nhập nội dung câu hỏi.";
    }

    if (dap_an === undefined || dap_an === null || dap_an === "") {
        return "Vui lòng nhập đáp án.";
    }

    if (!STATUSES.includes(trang_thai || "HOAT_DONG")) {
        return "Trạng thái câu hỏi không hợp lệ.";
    }

    if (
        cac_lua_chon !== undefined &&
        cac_lua_chon !== null &&
        !Array.isArray(cac_lua_chon) &&
        typeof cac_lua_chon !== "object"
    ) {
        return "Các lựa chọn phải có định dạng JSON.";
    }

    return null;
}

function validateQuestionByType(row, selectedType) {
    if (row.dang_cau_hoi !== selectedType) {
        return "Dạng câu hỏi trong file không khớp với dạng đã chọn.";
    }

    const options = row.cac_lua_chon;
    const answer = row.dap_an;

    switch (selectedType) {
        case "NHIEU_LUA_CHON": {
            if (
                !options ||
                typeof options !== "object" ||
                Array.isArray(options)
            ) {
                return "Các lựa chọn phải là một đối tượng JSON.";
            }

            const keys = Object.keys(options);

            if (keys.length < 2) {
                return "Câu hỏi phải có ít nhất 2 phương án.";
            }

            if (keys.some((key) => !["A", "B", "C", "D"].includes(key))) {
                return "Phương án chỉ được sử dụng các mã A, B, C, D.";
            }

            if (keys.some((key) => !String(options[key]).trim())) {
                return "Nội dung phương án không được để trống.";
            }

            if (
                !answer ||
                typeof answer !== "object" ||
                !keys.includes(answer.dap_an)
            ) {
                return "Đáp án phải là một trong các phương án đã khai báo.";
            }

            break;
        }

        case "DIEN_KHUYET": {
            const blanks = (row.noi_dung_cau_hoi.match(/____/g) || []).length;

            if (blanks === 0) {
                return "Nội dung câu hỏi phải có ký hiệu ____ tại vị trí cần điền.";
            }

            if (
                !answer ||
                !Array.isArray(answer.dap_an) ||
                answer.dap_an.length !== blanks
            ) {
                return `Cần khai báo đúng ${blanks} đáp án theo thứ tự các ô trống.`;
            }

            if (answer.dap_an.some((value) => !String(value).trim())) {
                return "Đáp án điền khuyết không được để trống.";
            }

            if (
                options != null &&
                (typeof options !== "object" || Array.isArray(options))
            ) {
                return "Thông tin gợi ý phải có định dạng JSON.";
            }

            break;
        }

        case "DUNG_SAI": {
            if (
                !options ||
                typeof options !== "object" ||
                Array.isArray(options)
            ) {
                return "Danh sách phát biểu không hợp lệ.";
            }

            const keys = Object.keys(options);

            if (keys.length === 0) {
                return "Phải có ít nhất một phát biểu.";
            }

            if (keys.some((key) => !String(options[key]).trim())) {
                return "Nội dung phát biểu không được để trống.";
            }

            if (
                !answer ||
                typeof answer !== "object" ||
                Array.isArray(answer)
            ) {
                return "Đáp án Đúng/Sai phải có định dạng JSON.";
            }

            if (
                keys.length !== Object.keys(answer).length ||
                keys.some((key) => typeof answer[key] !== "boolean")
            ) {
                return "Mỗi phát biểu phải có một đáp án true hoặc false tương ứng.";
            }

            break;
        }

        case "GHEP_HOP": {
            const left = options?.cot_trai;
            const right = options?.cot_phai;

            if (
                !left ||
                typeof left !== "object" ||
                Array.isArray(left) ||
                !right ||
                typeof right !== "object" ||
                Array.isArray(right)
            ) {
                return "Phải khai báo đầy đủ hai nhóm cot_trai và cot_phai.";
            }

            const leftKeys = Object.keys(left);
            const rightKeys = Object.keys(right);

            if (!leftKeys.length || !rightKeys.length) {
                return "Hai cột ghép phải có nội dung.";
            }

            if (
                [...Object.values(left), ...Object.values(right)].some(
                    (value) => !String(value).trim(),
                )
            ) {
                return "Nội dung hai cột ghép không được để trống.";
            }

            if (
                !answer ||
                typeof answer !== "object" ||
                Array.isArray(answer)
            ) {
                return "Đáp án ghép hợp không đúng định dạng JSON.";
            }

            if (
                leftKeys.length !== Object.keys(answer).length ||
                leftKeys.some((key) => !rightKeys.includes(String(answer[key])))
            ) {
                return "Đáp án phải ghép đầy đủ các mục bên trái với mã hợp lệ bên phải.";
            }

            if (new Set(Object.values(answer)).size !== leftKeys.length) {
                return "Mỗi mục bên phải chỉ được ghép với một mục bên trái.";
            }

            break;
        }

        default:
            return "Dạng câu hỏi không được hỗ trợ.";
    }

    return null;
}

/* =====================================================================
   IMPORT THEO 4 MẪU (mỗi dạng câu hỏi một file mẫu riêng)

   Cột chung của cả 4 mẫu:
     ma_cau_hoi_code, ma_hoc_phan (mã học phần, vd LTW), ma_chuan_dau_ra (vd A, B, C — mẫu của khoa),
     ma_chuong (vd LTW_CH02), muc_do_kho (DE / TRUNG_BINH / KHO),
     noi_dung_cau_hoi, giai_thich (tùy chọn), trang_thai (tùy chọn)
   Chương × CĐR là nhiều – nhiều nên ma_chuong bắt buộc; chương chưa liên kết với CĐR thì tự liên kết.
   Cột riêng:
     NHIEU_LUA_CHON : lua_chon_a..d, dap_an (A/B/C/D)
     DUNG_SAI       : phat_bieu_1..n, dap_an_1..n (D hoặc S)
     GHEP_HOP       : ve_trai_1..n, ve_phai_1..n (cùng số là một cặp đúng)
     DIEN_KHUYET    : dap_an_1..n theo thứ tự các chỗ trống ____ trong nội dung
   Server tự chuyển các cột này thành JSON cac_lua_chon / dap_an giống hệt
   dữ liệu mà form "Thêm câu hỏi" lưu.
   ===================================================================== */
const TYPE_LABELS = {
    NHIEU_LUA_CHON: "Nhiều lựa chọn",
    DUNG_SAI: "Đúng / Sai",
    GHEP_HOP: "Ghép hợp",
    DIEN_KHUYET: "Điền khuyết",
};

// Chương × CĐR là quan hệ nhiều – nhiều (một CĐR có thể thuộc nhiều chương) nên mỗi câu hỏi
// PHẢI ghi cả mã CĐR và mã chương để biết đúng cặp chương × CĐR (ma_lien_ket_chuong_cdr).
const COMMON_HEAD = [
    "ma_cau_hoi_code",
    "ma_hoc_phan",
    "ma_chuan_dau_ra",
    "ma_chuong",
    "muc_do_kho",
    "noi_dung_cau_hoi",
];
const COMMON_TAIL = ["giai_thich", "trang_thai"];
// Cột tùy chọn: chỉ cần khi CĐR / chương chưa có trong học phần (hệ thống tạo mới)
//   noi_dung_chuan_dau_ra  nội dung CĐR mới
//   ten_chuong             tên chương mới
const CATALOG_COLUMNS = ["noi_dung_chuan_dau_ra", "ten_chuong"];
/* Thứ tự cột của file mẫu: nội dung CĐR / tên chương đứng cạnh mã tương ứng */
function templateHeaders(spec) {
    const head = [];
    COMMON_HEAD.forEach((c) => {
        head.push(c);
        if (c === "ma_chuan_dau_ra") head.push("noi_dung_chuan_dau_ra");
        if (c === "ma_chuong") head.push("ten_chuong");
    });
    return [...head, ...spec.columns, ...COMMON_TAIL];
}
const MAX_IMPORT_ROWS = 1000;

const IMPORT_SPECS = {
    NHIEU_LUA_CHON: {
        file: "mau_nhieu_lua_chon",
        columns: [
            "lua_chon_a",
            "lua_chon_b",
            "lua_chon_c",
            "lua_chon_d",
            "dap_an",
        ],
        required: ["lua_chon_a", "lua_chon_b", "dap_an"],
        guide: "Nhập 2 đến 4 phương án vào lua_chon_a..d. Cột dap_an ghi chữ cái của phương án đúng (A, B, C hoặc D).",
        samples: [
            {
                ma_cau_hoi_code: "MAU_NLC_001",
                muc_do_kho: "DE",
                noi_dung_cau_hoi: "Thẻ HTML nào dùng để chèn hình ảnh?",
                lua_chon_a: "img",
                lua_chon_b: "a",
                lua_chon_c: "p",
                lua_chon_d: "div",
                dap_an: "A",
                giai_thich: "Thẻ img dùng để chèn hình ảnh vào trang.",
            },
            {
                ma_cau_hoi_code: "MAU_NLC_002",
                muc_do_kho: "TRUNG_BINH",
                noi_dung_cau_hoi: "Thuộc tính CSS nào dùng để đổi màu nền?",
                lua_chon_a: "color",
                lua_chon_b: "background-color",
                lua_chon_c: "border",
                lua_chon_d: "",
                dap_an: "B",
                giai_thich: "",
            },
        ],
    },
    DUNG_SAI: {
        file: "mau_dung_sai",
        columns: [
            "phat_bieu_1",
            "dap_an_1",
            "phat_bieu_2",
            "dap_an_2",
            "phat_bieu_3",
            "dap_an_3",
            "phat_bieu_4",
            "dap_an_4",
        ],
        required: ["phat_bieu_1", "dap_an_1"],
        guide: "Mỗi phát biểu đi kèm một cột đáp án cùng số: ghi D nếu đúng, S nếu sai. Có thể thêm cột phat_bieu_5, dap_an_5... nếu cần.",
        samples: [
            {
                ma_cau_hoi_code: "MAU_DS_001",
                muc_do_kho: "TRUNG_BINH",
                noi_dung_cau_hoi:
                    "Xét tính đúng sai của các phát biểu sau về CSS:",
                phat_bieu_1: "Thuộc tính color dùng để đổi màu chữ.",
                dap_an_1: "D",
                phat_bieu_2: "Bộ chọn #menu chọn phần tử theo class.",
                dap_an_2: "S",
                phat_bieu_3: "CSS có thể viết trong thẻ style.",
                dap_an_3: "D",
                giai_thich: "Dấu # chọn theo id, dấu chấm mới chọn theo class.",
            },
        ],
    },
    GHEP_HOP: {
        file: "mau_ghep_hop",
        columns: [
            "ve_trai_1",
            "ve_phai_1",
            "ve_trai_2",
            "ve_phai_2",
            "ve_trai_3",
            "ve_phai_3",
            "ve_trai_4",
            "ve_phai_4",
        ],
        required: ["ve_trai_1", "ve_phai_1", "ve_trai_2", "ve_phai_2"],
        guide: "Mỗi cặp ve_trai_N và ve_phai_N cùng số là một cặp ghép đúng. Cần ít nhất 2 cặp. Có thể thêm cột ve_trai_5, ve_phai_5... nếu cần.",
        samples: [
            {
                ma_cau_hoi_code: "MAU_GH_001",
                muc_do_kho: "TRUNG_BINH",
                noi_dung_cau_hoi: "Ghép mỗi thẻ HTML với chức năng tương ứng.",
                ve_trai_1: "Thẻ a",
                ve_phai_1: "Tạo liên kết",
                ve_trai_2: "Thẻ img",
                ve_phai_2: "Chèn hình ảnh",
                ve_trai_3: "Thẻ table",
                ve_phai_3: "Tạo bảng",
                giai_thich: "",
            },
        ],
    },
    DIEN_KHUYET: {
        file: "mau_dien_khuyet",
        columns: ["dap_an_1", "dap_an_2", "dap_an_3", "dap_an_4"],
        required: ["dap_an_1"],
        guide: "Trong noi_dung_cau_hoi, gõ ____ (4 dấu gạch dưới) tại mỗi chỗ trống. Cột dap_an_1, dap_an_2... là đáp án theo đúng thứ tự chỗ trống.",
        samples: [
            {
                ma_cau_hoi_code: "MAU_DK_001",
                muc_do_kho: "DE",
                noi_dung_cau_hoi:
                    "Ngôn ngữ ____ định nghĩa cấu trúc trang Web, còn ____ dùng để trình bày giao diện.",
                dap_an_1: "HTML",
                dap_an_2: "CSS",
                giai_thich: "",
            },
        ],
    },
};

const text = (value) => String(value ?? "").trim();

/* Bỏ dấu, viết hoa, đổi khoảng trắng thành _ : "Trung bình" -> "TRUNG_BINH" */
function normalizeToken(value) {
    return text(value)
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toUpperCase()
        .replace(/[\s/-]+/g, "_");
}

function parseStatus(value) {
    const token = normalizeToken(value);
    if (!token) return "HOAT_DONG";
    const aliases = { BAN_NHAP: "NHAP", NGUNG: "NGUNG_HOAT_DONG" };
    return aliases[token] || token;
}

function parseBoolean(value) {
    const token = normalizeToken(value);
    if (["D", "DUNG", "TRUE", "T", "1", "X"].includes(token)) return true;
    if (["S", "SAI", "FALSE", "F", "0"].includes(token)) return false;
    return undefined;
}

/* Chuẩn hóa nội dung để phát hiện câu hỏi trùng */
function normalizeContent(value) {
    return text(value).toLowerCase().replace(/\s+/g, " ");
}

/* Các số thứ tự N của nhóm cột prefix_N có trong dòng, tăng dần */
function numberedIndexes(raw, prefix) {
    const pattern = new RegExp(`^${prefix}_(\\d+)$`);
    return Object.keys(raw)
        .map((key) => pattern.exec(key))
        .filter(Boolean)
        .map((match) => Number(match[1]))
        .sort((a, b) => a - b);
}

/* Chuyển các cột riêng của từng dạng thành cac_lua_chon / dap_an (đúng định dạng form đang lưu) */
function buildAnswerFromRow(type, raw, content, errors) {
    if (type === "NHIEU_LUA_CHON") {
        const options = {};
        ["A", "B", "C", "D"].forEach((key) => {
            const value = text(raw[`lua_chon_${key.toLowerCase()}`]);
            if (value) options[key] = value;
        });
        const answer = text(raw.dap_an).toUpperCase();
        if (Object.keys(options).length < 2)
            errors.push("Cần ít nhất 2 phương án (lua_chon_a, lua_chon_b...).");
        if (!["A", "B", "C", "D"].includes(answer))
            errors.push("Cột dap_an phải là A, B, C hoặc D.");
        else if (!options[answer])
            errors.push(
                `Đáp án ${answer} chưa có nội dung phương án tương ứng.`,
            );
        return { cac_lua_chon: options, dap_an: { dap_an: answer } };
    }

    if (type === "DUNG_SAI") {
        const options = {};
        const answer = {};
        let count = 0;
        numberedIndexes(raw, "phat_bieu").forEach((index) => {
            const statement = text(raw[`phat_bieu_${index}`]);
            const rawAnswer = text(raw[`dap_an_${index}`]);
            if (!statement && !rawAnswer) return;
            if (!statement)
                return errors.push(
                    `dap_an_${index} có giá trị nhưng phat_bieu_${index} đang trống.`,
                );
            const value = parseBoolean(rawAnswer);
            if (value === undefined)
                return errors.push(
                    `dap_an_${index} phải là D (đúng) hoặc S (sai).`,
                );
            count += 1;
            options[count] = statement;
            answer[count] = value;
        });
        if (!count && !errors.length)
            errors.push("Cần ít nhất 1 phát biểu kèm đáp án D hoặc S.");
        return { cac_lua_chon: options, dap_an: answer };
    }

    if (type === "GHEP_HOP") {
        const left = {};
        const right = {};
        const answer = {};
        const letters = "abcdefghijklmnopqrstuvwxyz";
        let count = 0;
        numberedIndexes(raw, "ve_trai").forEach((index) => {
            const l = text(raw[`ve_trai_${index}`]);
            const r = text(raw[`ve_phai_${index}`]);
            if (!l && !r) return;
            if (!l || !r)
                return errors.push(
                    `Cặp ghép số ${index} phải có đủ ve_trai_${index} và ve_phai_${index}.`,
                );
            if (count >= letters.length)
                return errors.push("Tối đa 26 cặp ghép.");
            const rightKey = letters[count];
            count += 1;
            left[count] = l;
            right[rightKey] = r;
            answer[count] = rightKey;
        });
        if (count < 2 && !errors.length) errors.push("Cần ít nhất 2 cặp ghép.");
        return {
            cac_lua_chon: { cot_trai: left, cot_phai: right },
            dap_an: answer,
        };
    }

    // DIEN_KHUYET
    const blanks = (content.match(/____/g) || []).length;
    const filled = numberedIndexes(raw, "dap_an")
        .filter((index) => text(raw[`dap_an_${index}`]))
        .map((index) => index);
    const answers = [];
    if (!blanks) {
        errors.push(
            "Nội dung câu hỏi phải có ____ (4 dấu gạch dưới) tại mỗi chỗ trống.",
        );
    } else {
        for (let i = 1; i <= blanks; i++)
            answers.push(text(raw[`dap_an_${i}`]));
        if (answers.some((value) => !value)) {
            errors.push(
                `Câu hỏi có ${blanks} chỗ trống nên cần điền đủ dap_an_1 đến dap_an_${blanks}.`,
            );
        }
        if (filled.some((index) => index > blanks)) {
            errors.push(`Có nhiều đáp án hơn số chỗ trống (${blanks}).`);
        }
    }
    return { cac_lua_chon: null, dap_an: { dap_an: answers } };
}

/* Đọc file tải lên thành mảng dòng, tên cột đưa về chữ thường */
function readUploadedRows(file) {
    let workbook;
    if (/\.csv$/i.test(file.originalname)) {
        // Tự giải mã UTF-8 để tiếng Việt không bị lỗi khi file không có BOM
        const content = file.buffer.toString("utf8").replace(/^﻿/, "");
        workbook = XLSX.read(content, { type: "string", raw: true });
    } else {
        workbook = XLSX.read(file.buffer, { type: "buffer", cellDates: false });
    }
    const sheetName = workbook.SheetNames.includes("CauHoi")
        ? "CauHoi"
        : workbook.SheetNames[0];
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], {
        defval: "",
        raw: false,
    });
    return rows
        .map((row) => {
            const clean = {};
            Object.keys(row).forEach((key) => {
                clean[text(key).toLowerCase()] = row[key];
            });
            return clean;
        })
        .filter((row) => Object.values(row).some((value) => text(value)));
}

/* Nạp danh mục để đổi mã học phần / chương / CĐR thành khóa trong CSDL */
async function loadImportCatalog(connection, userId) {
    // Chỉ các học phần người nhập được làm việc (quản trị viên: mọi học phần)
    const own = scope.COURSE_FILTER("ma_hoc_phan");
    const [courses] = await connection.query(
        `SELECT ma_hoc_phan, ma_hoc_phan_code, trang_thai FROM hoc_phan WHERE ${own}`,
        [userId],
    );
    const [chapters] = await connection.query(
        `SELECT ma_chuong, ma_hoc_phan, ma_chuong_code, trang_thai FROM chuong_kien_thuc WHERE ${own}`,
        [userId],
    );
    const [outcomes] = await connection.query(
        `SELECT ma_chuan_dau_ra, ma_hoc_phan, ma_chuan_code, trang_thai FROM chuan_dau_ra WHERE ${own}`,
        [userId],
    );
    const [links] = await connection.query(
        `SELECT ma_lien_ket, ma_chuong, ma_chuan_dau_ra FROM chuong_chuan_dau_ra WHERE ${own}`,
        [userId],
    );
    const key = (value) => text(value).toUpperCase();
    // CĐR -> các chương ĐANG HOẠT ĐỘNG liên kết với CĐR (để lấy chương theo CĐR như ma trận)
    const chapterById = new Map(chapters.map((c) => [String(c.ma_chuong), c]));
    const chaptersOfOutcome = new Map();
    links.forEach((l) => {
        const ch = chapterById.get(String(l.ma_chuong));
        if (!ch || ch.trang_thai !== "HOAT_DONG") return;
        const k = String(l.ma_chuan_dau_ra);
        if (!chaptersOfOutcome.has(k)) chaptersOfOutcome.set(k, []);
        chaptersOfOutcome.get(k).push(ch);
    });
    return {
        chaptersOfOutcome,
        course: new Map(courses.map((c) => [key(c.ma_hoc_phan_code), c])),
        chapter: new Map(
            chapters.map((c) => [
                `${c.ma_hoc_phan}|${key(c.ma_chuong_code)}`,
                c,
            ]),
        ),
        outcome: new Map(
            outcomes.map((o) => [
                `${o.ma_hoc_phan}|${key(o.ma_chuan_code)}`,
                o,
            ]),
        ),
        link: new Map(
            links.map((l) => [
                `${l.ma_chuong}|${l.ma_chuan_dau_ra}`,
                l.ma_lien_ket,
            ]),
        ),
        key,
    };
}

/* Kiểm tra một dòng của file mẫu, trả về dòng đã chuẩn hóa + danh sách lỗi */
function convertImportRow(type, raw, line, catalog) {
    const errors = [];
    const code = text(raw.ma_cau_hoi_code);
    const courseCode = text(raw.ma_hoc_phan);
    const chapterCode = text(raw.ma_chuong);
    const outcomeCode = text(raw.ma_chuan_dau_ra).toUpperCase(); // mẫu của khoa: A, B, C, …
    const chapterName = text(raw.ten_chuong);
    const outcomeContent = text(raw.noi_dung_chuan_dau_ra ?? raw.noi_dung_cdr);
    const notes = []; // chương / CĐR / liên kết / mã câu hỏi sẽ được tạo tự động
    if (!code) notes.push("Mã câu hỏi để trống: hệ thống sẽ tự sinh mã khi nhập.");
    const difficulty = normalizeToken(raw.muc_do_kho);
    const content = text(raw.noi_dung_cau_hoi);
    const status = parseStatus(raw.trang_thai);

    if (code.length > 100) errors.push("Mã câu hỏi tối đa 100 ký tự.");
    if (!content) errors.push("Thiếu nội dung câu hỏi (noi_dung_cau_hoi).");
    if (!DIFFICULTIES.includes(difficulty))
        errors.push("muc_do_kho phải là DE, TRUNG_BINH hoặc KHO.");
    if (!STATUSES.includes(status))
        errors.push(
            "trang_thai phải là HOAT_DONG, NGUNG_HOAT_DONG, NHAP hoặc CHO_DUYET.",
        );
    if (
        raw.dang_cau_hoi !== undefined &&
        text(raw.dang_cau_hoi) &&
        normalizeToken(raw.dang_cau_hoi) !== type
    ) {
        errors.push(
            `Dòng này ghi dạng khác với ô đã chọn (${TYPE_LABELS[type]}).`,
        );
    }

    let courseId = null;
    let linkId = null;
    const course = catalog.course.get(catalog.key(courseCode));
    if (!courseCode) errors.push("Thiếu mã học phần (ma_hoc_phan).");
    else if (!course) errors.push(`Không có học phần mã "${courseCode}".`);
    else if (course.trang_thai !== "HOAT_DONG")
        errors.push(`Học phần "${courseCode}" đã ngừng hoạt động.`);
    else {
        courseId = course.ma_hoc_phan;
        const outcome = catalog.outcome.get(
            `${courseId}|${catalog.key(outcomeCode)}`,
        );
        const chapter = chapterCode
            ? catalog.chapter.get(`${courseId}|${catalog.key(chapterCode)}`)
            : null;
        if (!chapterCode) errors.push("Thiếu mã chương (ma_chuong).");
        else if (chapterCode.length > 50) errors.push("Mã chương tối đa 50 ký tự.");
        else if (!chapter)
            notes.push(`Tạo mới chương ${chapterCode}${chapterName ? ` – ${chapterName}` : ""}.`);
        if (!outcomeCode)
            errors.push("Thiếu mã chuẩn đầu ra (ma_chuan_dau_ra).");
        else if (outcomeCode.length > 50) errors.push("Mã chuẩn đầu ra tối đa 50 ký tự.");
        else if (!outcome && !outcomeCodeRule.isOutcomeCode(outcomeCode))
            errors.push(`CĐR "${outcomeCode}" chưa có trong học phần. ${outcomeCodeRule.RULE}`);
        else if (!outcome)
            notes.push(`Tạo mới chuẩn đầu ra ${outcomeCode}.`);
        if (chapterName.length > 255) errors.push("Tên chương tối đa 255 ký tự.");
        if (chapter && chapter.trang_thai && chapter.trang_thai !== "HOAT_DONG")
            errors.push(`Chương ${chapterCode} đang ngừng hoạt động.`);
        if (outcome && outcome.trang_thai && outcome.trang_thai !== "HOAT_DONG")
            errors.push(`Chuẩn đầu ra ${outcomeCode} đang ngừng hoạt động.`);
        if (chapter && outcome) {
            linkId =
                catalog.link.get(
                    `${chapter.ma_chuong}|${outcome.ma_chuan_dau_ra}`,
                ) || null;
            // Chương và CĐR đều đã có nhưng chưa liên kết: TỰ LIÊN KẾT khi nhập, giảng viên không phải
            // sang trang Học phần. Bước xem trước ghi rõ để kiểm tra trước khi xác nhận.
            if (!linkId) {
                const current = (catalog.chaptersOfOutcome.get(String(outcome.ma_chuan_dau_ra)) || []).map((c) => c.ma_chuong_code);
                notes.push(
                    `Tự liên kết chương ${chapterCode} với CĐR ${outcomeCode}${
                        current.length ? ` (CĐR này hiện thuộc ${current.join(", ")})` : ""
                    }.`,
                );
            }
        }
    }

    const { cac_lua_chon, dap_an } = buildAnswerFromRow(
        type,
        raw,
        content,
        errors,
    );

    return {
        errors,
        notes,
        row: {
            ma_cau_hoi_code: code,
            ma_hoc_phan: courseId,
            ma_lien_ket_chuong_cdr: linkId,
            dang_cau_hoi: type,
            muc_do_kho: difficulty,
            noi_dung_cau_hoi: content,
            cac_lua_chon,
            dap_an,
            giai_thich: text(raw.giai_thich),
            trang_thai: status,
            // Các trường chỉ để hiển thị ở bảng xem trước
            dong: line,
            ma_hoc_phan_code: courseCode,
            ma_chuong_code: chapterCode,
            ma_chuan_code: outcomeCode,
            ten_chuong: chapterName,
            noi_dung_chuan_dau_ra: outcomeContent,
        },
    };
}

/* Tạo chương / CĐR / liên kết còn thiếu cho các dòng nhập (trong transaction),
   rồi gán ma_lien_ket_chuong_cdr cho từng dòng. Trả về số mục đã tạo. */
async function ensureImportCatalog(connection, rows, userId) {
    const created = { chapters: 0, outcomes: 0, links: 0 };
    const key = (v) => text(v).toUpperCase();
    const courseIds = [...new Set(rows.map((r) => r.ma_hoc_phan).filter((id) => Number.isInteger(id) && id > 0))];
    if (!courseIds.length) return created;
    // Khoá các học phần để hai lần nhập cùng lúc không tạo trùng chương / CĐR
    await connection.query(
        `SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan IN (?) AND ${scope.COURSE_FILTER("ma_hoc_phan")} FOR UPDATE`,
        [courseIds, userId],
    );
    const [chapters] = await connection.query(
        "SELECT ma_chuong, ma_hoc_phan, ma_chuong_code FROM chuong_kien_thuc WHERE ma_hoc_phan IN (?)",
        [courseIds],
    );
    const [outcomes] = await connection.query(
        "SELECT ma_chuan_dau_ra, ma_hoc_phan, ma_chuan_code FROM chuan_dau_ra WHERE ma_hoc_phan IN (?)",
        [courseIds],
    );
    const [links] = await connection.query(
        "SELECT ma_lien_ket, ma_chuong, ma_chuan_dau_ra FROM chuong_chuan_dau_ra WHERE ma_hoc_phan IN (?)",
        [courseIds],
    );
    const chapterMap = new Map(chapters.map((c) => [`${c.ma_hoc_phan}|${key(c.ma_chuong_code)}`, c.ma_chuong]));
    const outcomeMap = new Map(outcomes.map((o) => [`${o.ma_hoc_phan}|${key(o.ma_chuan_code)}`, o.ma_chuan_dau_ra]));
    const linkMap = new Map(links.map((l) => [`${l.ma_chuong}|${l.ma_chuan_dau_ra}`, l.ma_lien_ket]));
    const nextOrder = async (table, courseId) => {
        const [[r]] = await connection.query(
            `SELECT COALESCE(MAX(thu_tu_hien_thi), 0) + 1 AS n FROM ${table} WHERE ma_hoc_phan = ?`,
            [courseId],
        );
        return Number(r.n);
    };

    for (const row of rows) {
        const courseId = row.ma_hoc_phan;
        const chapterCode = text(row.ma_chuong_code);
        const outcomeCode = text(row.ma_chuan_code);
        if (!courseId || !chapterCode || !outcomeCode) continue;

        const chKey = `${courseId}|${key(chapterCode)}`;
        if (!chapterMap.has(chKey)) {
            const [r] = await connection.query(
                `INSERT INTO chuong_kien_thuc (ma_hoc_phan, ma_chuong_code, ten_chuong, thu_tu_hien_thi)
                 VALUES (?, ?, ?, ?)`,
                [courseId, chapterCode, text(row.ten_chuong) || `Chương ${chapterCode}`, await nextOrder("chuong_kien_thuc", courseId)],
            );
            chapterMap.set(chKey, r.insertId);
            created.chapters++;
        }
        const ocKey = `${courseId}|${key(outcomeCode)}`;
        if (!outcomeMap.has(ocKey)) {
            const [r] = await connection.query(
                `INSERT INTO chuan_dau_ra (ma_hoc_phan, ma_chuan_code, noi_dung_chuan_dau_ra, thu_tu_hien_thi)
                 VALUES (?, ?, ?, ?)`,
                [courseId, outcomeCode.toUpperCase(), text(row.noi_dung_chuan_dau_ra) || `Chuẩn đầu ra ${outcomeCode.toUpperCase()}`, await nextOrder("chuan_dau_ra", courseId)],
            );
            outcomeMap.set(ocKey, r.insertId);
            created.outcomes++;
        }
        const chapterId = chapterMap.get(chKey);
        const outcomeId = outcomeMap.get(ocKey);
        const lkKey = `${chapterId}|${outcomeId}`;
        if (!linkMap.has(lkKey)) {
            const [r] = await connection.query(
                `INSERT INTO chuong_chuan_dau_ra (ma_hoc_phan, ma_chuong, ma_chuan_dau_ra, ghi_chu)
                 VALUES (?, ?, ?, ?)`,
                [courseId, chapterId, outcomeId, "Tạo khi import câu hỏi"],
            );
            linkMap.set(lkKey, r.insertId);
            created.links++;
        }
        row.ma_lien_ket_chuong_cdr = linkMap.get(lkKey);
    }
    return created;
}

/* Cột hợp lệ của file mẫu: cột chung + cột riêng của dạng (cho phép thêm prefix_N) */
function unknownColumns(type, headers) {
    const spec = IMPORT_SPECS[type];
    const fixed = new Set([...COMMON_HEAD, ...CATALOG_COLUMNS, "noi_dung_cdr", ...spec.columns, ...COMMON_TAIL, "dang_cau_hoi"]);
    const numbered = [...new Set(spec.columns.map((c) => c.replace(/_\d+$/, "")))]
        .filter((prefix) => spec.columns.some((c) => c !== prefix && c.startsWith(prefix + "_")));
    return headers.filter(
        (h) =>
            h &&
            !/^__empty/.test(h) &&
            !fixed.has(h) &&
            !numbered.some((prefix) => new RegExp(`^${prefix}_\\d+$`).test(h)),
    );
}

/* Câu hỏi khác (khác excludeId) có cùng nội dung trong cùng học phần */
async function findSameContent(connection, courseId, content, excludeId = null) {
    const [rows] = await connection.query(
        `SELECT ma_cau_hoi, ma_cau_hoi_code, noi_dung_cau_hoi
           FROM cau_hoi
          WHERE ma_hoc_phan = ? ${excludeId ? "AND ma_cau_hoi <> ?" : ""}`,
        excludeId ? [courseId, excludeId] : [courseId],
    );
    const key = normalizeContent(content);
    return rows.find((row) => normalizeContent(row.noi_dung_cau_hoi) === key) || null;
}

/* Ghi bản chụp nội dung cho các dòng cau_hoi_trong_de chưa có (đề cũ).
   Dùng trước khi sửa câu hỏi và khi duyệt đề, để đề không đổi theo câu gốc. */
async function backfillSnapshots(connection, { questionId = null, examId = null }) {
    const where = questionId ? "ct.ma_cau_hoi = ?" : "ct.ma_de_thi = ?";
    await connection.query(
        `UPDATE cau_hoi_trong_de ct
           JOIN cau_hoi q              ON q.ma_cau_hoi = ct.ma_cau_hoi
           JOIN chuong_chuan_dau_ra lk ON lk.ma_lien_ket = q.ma_lien_ket_chuong_cdr
           JOIN chuong_kien_thuc c     ON c.ma_chuong = lk.ma_chuong
           JOIN chuan_dau_ra cdr       ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
            SET ct.ban_chup_noi_dung = JSON_OBJECT(
                    'ma_cau_hoi_code', q.ma_cau_hoi_code,
                    'noi_dung_cau_hoi', q.noi_dung_cau_hoi,
                    'dang_cau_hoi', q.dang_cau_hoi,
                    'muc_do_kho', q.muc_do_kho,
                    'cac_lua_chon', q.cac_lua_chon,
                    'dap_an', q.dap_an,
                    'giai_thich', q.giai_thich,
                    'ten_chuong', c.ten_chuong,
                    'ma_chuan_code', cdr.ma_chuan_code)
          WHERE ${where} AND ct.ban_chup_noi_dung IS NULL`,
        [questionId || examId],
    );
}

/* Mã câu hỏi duy nhất trong từng học phần: khoá "maHocPhan|MÃ" */
const codeKeyOf = (row) =>
    `${row.ma_hoc_phan || "?"}|${text(row.ma_cau_hoi_code).toUpperCase()}`;

/* Các mã câu hỏi đã có trong cùng học phần (theo khoá codeKeyOf) */
async function findExistingCodes(connection, rows) {
    const courseIds = [...new Set(rows.map((r) => Number(r.ma_hoc_phan)).filter((v) => v > 0))];
    if (!courseIds.length) return new Set();
    const [found] = await connection.query(
        "SELECT ma_hoc_phan, ma_cau_hoi_code FROM cau_hoi WHERE ma_hoc_phan IN (?)",
        [courseIds],
    );
    return new Set(found.map(codeKeyOf));
}

/* Nội dung (đã chuẩn hóa) của các câu hỏi đang có, theo học phần */
async function findExistingContents(connection, courseIds) {
    const list = [...new Set(courseIds.filter(Boolean))];
    const result = new Map();
    if (!list.length) return result;
    const [rows] = await connection.query(
        "SELECT ma_hoc_phan, ma_cau_hoi_code, noi_dung_cau_hoi FROM cau_hoi WHERE ma_hoc_phan IN (?)",
        [list],
    );
    rows.forEach((row) => {
        result.set(
            `${row.ma_hoc_phan}|${normalizeContent(row.noi_dung_cau_hoi)}`,
            row.ma_cau_hoi_code,
        );
    });
    return result;
}

// Danh sách câu hỏi và bộ lọc
router.get("/", async (req, res) => {
    try {
        const {
            keyword = "",
            hoc_phan = "",
            muc_do = "",
            dang = "",
            trang_thai = "",
        } = req.query;

        const conditions = [scope.COURSE_FILTER("ch.ma_hoc_phan")];
        const params = [scope.uid(req)];

        if (String(keyword).trim()) {
            conditions.push(`(
        ch.ma_cau_hoi_code LIKE ?
        OR ch.noi_dung_cau_hoi LIKE ?
      )`);
            params.push(
                `%${String(keyword).trim()}%`,
                `%${String(keyword).trim()}%`,
            );
        }

        if (hoc_phan) {
            conditions.push("ch.ma_hoc_phan = ?");
            params.push(hoc_phan);
        }

        if (muc_do && DIFFICULTIES.includes(muc_do)) {
            conditions.push("ch.muc_do_kho = ?");
            params.push(muc_do);
        }

        if (dang && QUESTION_TYPES.includes(dang)) {
            conditions.push("ch.dang_cau_hoi = ?");
            params.push(dang);
        }

        if (trang_thai && STATUSES.includes(trang_thai)) {
            conditions.push("ch.trang_thai = ?");
            params.push(trang_thai);
        }

        const where = conditions.length
            ? `WHERE ${conditions.join(" AND ")}`
            : "";

        const [rows] = await db.query(
            `
      SELECT
        ch.ma_cau_hoi,
        ch.ma_cau_hoi_code,
        ch.ma_hoc_phan,
        ch.ma_lien_ket_chuong_cdr,
        ch.dang_cau_hoi,
        ch.muc_do_kho,
        ch.noi_dung_cau_hoi,
        ch.cac_lua_chon,
        ch.dap_an,
        ch.giai_thich,
        ch.trang_thai,
        ch.so_lan_su_dung,
        ch.ngay_tao,
        ch.ngay_cap_nhat,
        hp.ma_hoc_phan_code,
        hp.ten_hoc_phan,
        ck.ma_chuong_code,
        ck.ten_chuong,
        cdr.ma_chuan_code,
        cdr.noi_dung_chuan_dau_ra
      FROM cau_hoi ch
      JOIN hoc_phan hp
        ON hp.ma_hoc_phan = ch.ma_hoc_phan
      JOIN chuong_chuan_dau_ra lk
        ON lk.ma_lien_ket = ch.ma_lien_ket_chuong_cdr
        AND lk.ma_hoc_phan = ch.ma_hoc_phan
      JOIN chuong_kien_thuc ck
        ON ck.ma_chuong = lk.ma_chuong
        AND ck.ma_hoc_phan = lk.ma_hoc_phan
      JOIN chuan_dau_ra cdr
        ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
        AND cdr.ma_hoc_phan = lk.ma_hoc_phan
      ${where}
      -- Xếp theo mã BM02: học phần → CĐR → loại hình (I–IV) → mức độ → STT
      ORDER BY hp.ma_hoc_phan_code,
               cdr.ma_chuan_code,
               FIELD(ch.dang_cau_hoi, 'NHIEU_LUA_CHON', 'DUNG_SAI', 'GHEP_HOP', 'DIEN_KHUYET'),
               FIELD(ch.muc_do_kho, 'DE', 'TRUNG_BINH', 'KHO'),
               CAST(SUBSTRING_INDEX(ch.ma_cau_hoi_code, '-', -1) AS UNSIGNED),
               ch.ma_cau_hoi_code
    `,
            params,
        );

        const questions = rows.map((row) => ({
            ...row,
            cac_lua_chon: parseJson(row.cac_lua_chon, []),
            dap_an: parseJson(row.dap_an, null),
        }));

        res.json({ success: true, questions });
    } catch (error) {
        console.error("Lỗi lấy danh sách câu hỏi:", error.message);
        res.status(500).json({
            success: false,
            message: "Không lấy được danh sách câu hỏi.",
        });
    }
});

// Dữ liệu cho các ô chọn trong biểu mẫu
router.get("/options", async (req, res) => {
    try {
        const [courses] = await db.query(
            `
      SELECT ma_hoc_phan, ma_hoc_phan_code, ten_hoc_phan
      FROM hoc_phan
      WHERE trang_thai = 'HOAT_DONG' AND ${scope.COURSE_FILTER("ma_hoc_phan")}
      ORDER BY ten_hoc_phan
    `,
            [scope.uid(req)],
        );

        const [links] = await db.query(
            `
      SELECT
        lk.ma_lien_ket,
        lk.ma_hoc_phan,
        ck.ten_chuong,
        cdr.ma_chuan_code,
        cdr.noi_dung_chuan_dau_ra
      FROM chuong_chuan_dau_ra lk
      JOIN chuong_kien_thuc ck
        ON ck.ma_chuong = lk.ma_chuong
        AND ck.ma_hoc_phan = lk.ma_hoc_phan
      JOIN chuan_dau_ra cdr
        ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
        AND cdr.ma_hoc_phan = lk.ma_hoc_phan
      WHERE ck.trang_thai = 'HOAT_DONG'
        AND cdr.trang_thai = 'HOAT_DONG'
        AND ${scope.COURSE_FILTER("lk.ma_hoc_phan")}
      ORDER BY lk.ma_hoc_phan, ck.thu_tu_hien_thi, cdr.thu_tu_hien_thi
    `,
            [scope.uid(req)],
        );

        res.json({ success: true, courses, links });
    } catch (error) {
        console.error("Lỗi lấy dữ liệu biểu mẫu:", error.message);
        res.status(500).json({
            success: false,
            message: "Không lấy được dữ liệu học phần và chuẩn đầu ra.",
        });
    }
});

// Tải file mẫu theo dạng câu hỏi: /import/template/NHIEU_LUA_CHON?format=xlsx|csv
router.get("/import/template/:type", async (req, res) => {
    const type = req.params.type;
    const spec = IMPORT_SPECS[type];
    if (!spec) {
        return res
            .status(400)
            .json({ success: false, message: "Dạng câu hỏi không hợp lệ." });
    }
    const format = req.query.format === "csv" ? "csv" : "xlsx";

    try {
        // Danh mục mã hợp lệ để người dùng tra cứu, đồng thời lấy mã thật cho dòng mẫu
        let catalogRows = [];
        try {
            [catalogRows] = await db.query(`
                SELECT hp.ma_hoc_phan_code, hp.ten_hoc_phan, ck.ma_chuong_code, ck.ten_chuong,
                       cdr.ma_chuan_code, cdr.noi_dung_chuan_dau_ra
                FROM chuong_chuan_dau_ra lk
                JOIN hoc_phan hp ON hp.ma_hoc_phan = lk.ma_hoc_phan
                JOIN chuong_kien_thuc ck ON ck.ma_chuong = lk.ma_chuong
                JOIN chuan_dau_ra cdr ON cdr.ma_chuan_dau_ra = lk.ma_chuan_dau_ra
                WHERE ${scope.COURSE_FILTER("hp.ma_hoc_phan")} AND hp.trang_thai = 'HOAT_DONG' AND ck.trang_thai = 'HOAT_DONG' AND cdr.trang_thai = 'HOAT_DONG'
                ORDER BY hp.ma_hoc_phan_code, ck.thu_tu_hien_thi, cdr.thu_tu_hien_thi`, [scope.uid(req)]);
        } catch (error) {
            console.error("Lỗi lấy danh mục cho file mẫu:", error.message);
        }
        const first = catalogRows[0] || {};

        const headers = templateHeaders(spec);
        const data = spec.samples.map((sample) => {
            const full = {
                ma_hoc_phan: first.ma_hoc_phan_code || "LTW",
                ma_chuong: first.ma_chuong_code || "CH01",
                ten_chuong: first.ten_chuong || "Tổng quan",
                ma_chuan_dau_ra: first.ma_chuan_code || "A",
                noi_dung_chuan_dau_ra: first.noi_dung_chuan_dau_ra || "Mô tả nội dung chuẩn đầu ra",
                trang_thai: "HOAT_DONG",
                ...sample,
            };
            return headers.map((header) => full[header] ?? "");
        });

        const sheet = XLSX.utils.aoa_to_sheet([headers, ...data]);
        sheet["!cols"] = headers.map((header) => ({
            wch: header === "noi_dung_cau_hoi" ? 55 : 22,
        }));

        if (format === "csv") {
            res.setHeader("Content-Type", "text/csv; charset=utf-8");
            res.setHeader(
                "Content-Disposition",
                `attachment; filename="${spec.file}.csv"`,
            );
            return res.send("﻿" + XLSX.utils.sheet_to_csv(sheet));
        }

        const guide = XLSX.utils.aoa_to_sheet([
            [`MẪU IMPORT CÂU HỎI DẠNG: ${TYPE_LABELS[type]}`],
            [],
            [
                "1. Nhập dữ liệu vào sheet CauHoi, mỗi dòng là một câu hỏi. Xóa các dòng mẫu trước khi nhập.",
            ],
            ["2. Không đổi tên các cột ở dòng đầu tiên."],
            [
                "3. ma_hoc_phan, ma_chuan_dau_ra, ma_chuong là MÃ (không phải tên) và đều BẮT BUỘC. Mã học phần phải là học phần bạn được phân công. Một CĐR có thể thuộc nhiều chương nên phải ghi rõ chương của từng câu. Xem mã ở sheet DanhMuc.",
            ],
            [
                "   Chương chưa liên kết với CĐR thì hệ thống TỰ LIÊN KẾT khi nhập (có ghi ở bước xem trước). Chương / CĐR chưa có thì được tạo mới: điền ten_chuong / noi_dung_chuan_dau_ra (để trống thì lấy mã làm tên).",
            ],
            ["4. muc_do_kho: DE, TRUNG_BINH hoặc KHO."],
            [
                "5. trang_thai (tùy chọn): HOAT_DONG, NHAP, CHO_DUYET, NGUNG_HOAT_DONG. Để trống = HOAT_DONG.",
            ],
            [`6. ${spec.guide}`],
            ["7. ma_cau_hoi_code: để trống thì hệ thống tự sinh mã theo mẫu BM02: [Mã CĐR][Loại hình I/II/III/IV][Mức độ 1/2/3]-[STT], ví dụ AI1-1, BIII2-14. Nếu tự đặt mã thì không được trùng với câu đã có trong học phần."],
        ]);
        guide["!cols"] = [{ wch: 120 }];

        const catalog = XLSX.utils.aoa_to_sheet([
            [
                "ma_hoc_phan",
                "ten_hoc_phan",
                "ma_chuong",
                "ten_chuong",
                "ma_chuan_dau_ra",
                "noi_dung_chuan_dau_ra",
            ],
            ...catalogRows.map((row) => [
                row.ma_hoc_phan_code,
                row.ten_hoc_phan,
                row.ma_chuong_code,
                row.ten_chuong,
                row.ma_chuan_code,
                row.noi_dung_chuan_dau_ra,
            ]),
        ]);
        catalog["!cols"] = [
            { wch: 14 },
            { wch: 32 },
            { wch: 16 },
            { wch: 36 },
            { wch: 18 },
            { wch: 70 },
        ];

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, sheet, "CauHoi");
        XLSX.utils.book_append_sheet(workbook, guide, "HuongDan");
        XLSX.utils.book_append_sheet(workbook, catalog, "DanhMuc");

        res.setHeader(
            "Content-Type",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        );
        res.setHeader(
            "Content-Disposition",
            `attachment; filename="${spec.file}.xlsx"`,
        );
        res.send(XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }));
    } catch (error) {
        console.error("Lỗi tạo file mẫu:", error.message);
        res.status(500).json({
            success: false,
            message: "Không tạo được file mẫu.",
        });
    }
});

// Xem trước và kiểm tra: mỗi dạng câu hỏi một file, tên field là mã dạng câu hỏi
router.post("/import/preview", (req, res) => {
    const fields = QUESTION_TYPES.map((type) => ({ name: type, maxCount: 1 }));

    upload.fields(fields)(req, res, async (uploadError) => {
        if (uploadError) {
            return res.status(400).json({
                success: false,
                message:
                    uploadError.code === "LIMIT_FILE_SIZE"
                        ? "File vượt quá giới hạn 5 MB."
                        : uploadError.message,
            });
        }

        const uploaded = QUESTION_TYPES.filter(
            (type) => req.files?.[type]?.[0],
        );
        if (!uploaded.length) {
            return res.status(400).json({
                success: false,
                message: "Vui lòng chọn ít nhất một file CSV hoặc Excel.",
            });
        }

        try {
            // 1. Đọc từng file và kiểm tra tên cột
            const parsed = [];
            for (const type of uploaded) {
                const file = req.files[type][0];
                const label = TYPE_LABELS[type];
                let rawRows;
                try {
                    rawRows = readUploadedRows(file);
                } catch (error) {
                    return res.status(400).json({
                        success: false,
                        message: `Không đọc được file ${label} (${file.originalname}). Hãy kiểm tra định dạng file.`,
                    });
                }
                if (!rawRows.length) {
                    return res.status(400).json({
                        success: false,
                        message: `File ${label} (${file.originalname}) không có dòng dữ liệu nào.`,
                    });
                }
                const headers = Object.keys(rawRows[0]);
                // ma_cau_hoi_code không bắt buộc: thiếu cột / ô trống thì hệ thống tự sinh mã
                const missing = [
                    ...COMMON_HEAD.filter((column) => column !== "ma_cau_hoi_code"),
                    ...IMPORT_SPECS[type].required,
                ].filter((column) => !headers.includes(column));
                const unknown = unknownColumns(type, headers);
                if (missing.length) {
                    return res.status(400).json({
                        success: false,
                        message:
                            `File ${label} (${file.originalname}) thiếu cột bắt buộc: ${missing.join(", ")}.` +
                            (unknown.length
                                ? ` Có cột không đúng tên mẫu: ${unknown.join(", ")} (có thể gõ sai tên cột).`
                                : "") +
                            ` Hãy dùng đúng file mẫu của dạng ${label}.`,
                        missing_columns: missing,
                        unknown_columns: unknown,
                    });
                }
                if (unknown.length) {
                    return res.status(400).json({
                        success: false,
                        message: `File ${label} (${file.originalname}) có cột không đúng tên mẫu: ${unknown.join(", ")}. Hãy sửa lại tên cột theo file mẫu của dạng ${label}.`,
                        missing_columns: [],
                        unknown_columns: unknown,
                    });
                }
                parsed.push({ type, file, rawRows });
            }

            const total = parsed.reduce(
                (sum, item) => sum + item.rawRows.length,
                0,
            );
            if (total > MAX_IMPORT_ROWS) {
                return res.status(400).json({
                    success: false,
                    message: `Mỗi lần chỉ được nhập tối đa ${MAX_IMPORT_ROWS} câu hỏi (đang có ${total}).`,
                });
            }

            // 2. Chuyển từng dòng và kiểm tra theo danh mục
            const catalog = await loadImportCatalog(db, scope.uid(req));
            const rows = [];
            const rowErrors = [];
            const rowWarnings = [];
            const rowNotes = []; // chương / CĐR / liên kết sẽ được tạo tự động
            parsed.forEach(({ type, rawRows }) => {
                rawRows.forEach((raw, index) => {
                    const result = convertImportRow(
                        type,
                        raw,
                        index + 2,
                        catalog,
                    );
                    rows.push(result.row);
                    rowErrors.push(result.errors);
                    rowWarnings.push([]);
                    rowNotes.push(result.notes || []);
                });
            });

            // Mã theo dạng BM02 nhưng không khớp CĐR / loại hình / mức độ của dòng -> cảnh báo
            rows.forEach((row, index) => {
                const code = String(row.ma_cau_hoi_code || "");
                if (!code || !BM02_SHAPE.test(code)) return;
                const prefix = bm02Prefix(row.ma_chuan_code, row.dang_cau_hoi, row.muc_do_kho);
                if (prefix && !code.toUpperCase().startsWith(prefix))
                    rowWarnings[index].push(
                        `Mã ${code} không khớp quy tắc BM02 của dòng này (nên bắt đầu bằng ${prefix}).`,
                    );
            });

            // 3. Trùng mã: trong các file và với hệ thống
            const existingCodes = await findExistingCodes(db, rows);
            const seenCodes = new Set();
            rows.forEach((row, index) => {
                if (!row.ma_cau_hoi_code) return;
                const codeKey = codeKeyOf(row);
                if (seenCodes.has(codeKey))
                    rowErrors[index].push(
                        "Mã câu hỏi bị trùng trong các file đang nhập (cùng học phần).",
                    );
                seenCodes.add(codeKey);
                if (existingCodes.has(codeKey))
                    rowErrors[index].push(
                        "Mã câu hỏi đã có trong học phần này.",
                    );
            });

            // 4. Trùng nội dung trong cùng học phần: chặn nhập
            const existingContents = await findExistingContents(
                db,
                rows.map((row) => row.ma_hoc_phan),
            );
            const seenContents = new Map();
            rows.forEach((row, index) => {
                if (!row.ma_hoc_phan || !row.noi_dung_cau_hoi) return;
                const contentKey = `${row.ma_hoc_phan}|${normalizeContent(row.noi_dung_cau_hoi)}`;
                if (existingContents.has(contentKey)) {
                    rowErrors[index].push(
                        `Nội dung trùng với câu ${existingContents.get(contentKey)} đã có trong hệ thống.`,
                    );
                }
                if (seenContents.has(contentKey)) {
                    rowErrors[index].push(
                        `Nội dung trùng với câu ${seenContents.get(contentKey)} trong file đang nhập.`,
                    );
                } else {
                    seenContents.set(
                        contentKey,
                        row.ma_cau_hoi_code || `dòng ${row.dong}`,
                    );
                }
            });

            const errors = [];
            const warnings = [];
            rows.forEach((row, index) => {
                if (rowErrors[index].length) {
                    errors.push({
                        index,
                        dong: row.dong,
                        dang_cau_hoi: row.dang_cau_hoi,
                        ma_cau_hoi_code: row.ma_cau_hoi_code,
                        loi: [...new Set(rowErrors[index])],
                    });
                }
                if (rowWarnings[index].length) {
                    warnings.push({ index, canh_bao: rowWarnings[index] });
                }
            });

            // Tổng hợp những gì sẽ được tạo tự động (mỗi chương / CĐR chỉ đếm một lần)
            const willCreate = { chapters: new Set(), outcomes: new Set(), links: new Set() };
            rows.forEach((row, index) => {
                (rowNotes[index] || []).forEach((note) => {
                    const m = note.match(/^Tạo mới (chương|chuẩn đầu ra) ([^\s–.]+)/);
                    if (m) willCreate[m[1] === "chương" ? "chapters" : "outcomes"].add(`${row.ma_hoc_phan}|${m[2]}`);
                    const l = note.match(/^Tự liên kết chương (\S+) với CĐR (\S+?)[.( ]/);
                    if (l) willCreate.links.add(`${row.ma_hoc_phan}|${l[1]}|${l[2]}`);
                });
            });
            res.json({
                success: true,
                message: errors.length
                    ? "File có dữ liệu chưa hợp lệ. Hãy sửa lỗi trước khi nhập."
                    : "Dữ liệu hợp lệ, có thể xác nhận nhập.",
                tao_moi: {
                    chuong: willCreate.chapters.size,
                    chuan_dau_ra: willCreate.outcomes.size,
                    lien_ket: willCreate.links.size,
                },
                notes: rows
                    .map((row, index) => ({ index, ghi_chu: rowNotes[index] || [] }))
                    .filter((n) => n.ghi_chu.length),
                total: rows.length,
                valid: rows.length - errors.length,
                invalid: errors.length,
                warned: warnings.length,
                files: parsed.map(({ type, file, rawRows }) => ({
                    dang_cau_hoi: type,
                    ten_file: file.originalname,
                    so_dong: rawRows.length,
                })),
                errors,
                warnings,
                rows,
            });
        } catch (error) {
            console.error("Lỗi xem trước file import:", error);
            res.status(500).json({
                success: false,
                message: "Không kiểm tra được file. Hãy thử lại.",
            });
        }
    });
});

// Xác nhận nhập các dòng đã xem trước (kiểm tra lại toàn bộ trước khi ghi)
router.post("/import/commit", async (req, res) => {
    const rows = req.body?.rows;

    if (!Array.isArray(rows) || rows.length === 0) {
        return res
            .status(400)
            .json({ success: false, message: "Không có dữ liệu để nhập." });
    }
    if (rows.length > MAX_IMPORT_ROWS) {
        return res.status(400).json({
            success: false,
            message: `Mỗi lần chỉ được nhập tối đa ${MAX_IMPORT_ROWS} câu hỏi.`,
        });
    }

    let connection;

    try {
        connection = await db.getConnection();
        await connection.beginTransaction();

        const clean = rows.map((row) => ({
            ma_cau_hoi_code: text(row?.ma_cau_hoi_code),
            ma_hoc_phan: Number(row?.ma_hoc_phan),
            ma_lien_ket_chuong_cdr: Number(row?.ma_lien_ket_chuong_cdr),
            dang_cau_hoi: text(row?.dang_cau_hoi),
            muc_do_kho: text(row?.muc_do_kho),
            noi_dung_cau_hoi: text(row?.noi_dung_cau_hoi),
            cac_lua_chon: row?.cac_lua_chon ?? null,
            dap_an: row?.dap_an,
            giai_thich: text(row?.giai_thich),
            trang_thai: text(row?.trang_thai) || "HOAT_DONG",
            dong: row?.dong,
            ma_chuong_code: text(row?.ma_chuong_code),
            ma_chuan_code: text(row?.ma_chuan_code),
            ten_chuong: text(row?.ten_chuong),
            noi_dung_chuan_dau_ra: text(row?.noi_dung_chuan_dau_ra),
        }));

        // Mọi dòng phải thuộc học phần ĐANG HOẠT ĐỘNG của giảng viên đang nhập
        const [ownedRows] = await connection.query(
            `SELECT ma_hoc_phan FROM hoc_phan WHERE ${scope.COURSE_FILTER("ma_hoc_phan")} AND trang_thai = 'HOAT_DONG'`,
            [scope.uid(req)],
        );
        const owned = new Set(ownedRows.map((r) => Number(r.ma_hoc_phan)));
        // Tạo chương / CĐR / liên kết còn thiếu rồi gán mã liên kết cho từng dòng
        const created = await ensureImportCatalog(
            connection,
            clean.filter((row) => owned.has(row.ma_hoc_phan)),
            scope.uid(req),
        );
        // Sinh mã cho các dòng để trống mã (học phần đã được khoá ở bước trên)
        created.codes = 0;
        const blankByCourse = new Map();
        clean.forEach((row) => {
            if (row.ma_cau_hoi_code || !owned.has(row.ma_hoc_phan)) return;
            if (!blankByCourse.has(row.ma_hoc_phan)) blankByCourse.set(row.ma_hoc_phan, []);
            blankByCourse.get(row.ma_hoc_phan).push(row);
        });
        for (const [courseId, list] of blankByCourse) {
            // Mã theo BM02: [CĐR][loại hình][mức độ]-[STT]; không đụng mã đang có trong chính file nhập
            const inFile = new Set(clean.map((r) => r.ma_cau_hoi_code.toUpperCase()).filter(Boolean));
            const codes = await nextBm02Codes(
                connection,
                courseId,
                list.map((row) => ({ outcomeCode: row.ma_chuan_code, type: row.dang_cau_hoi, level: row.muc_do_kho })),
                inFile,
            );
            list.forEach((row, i) => (row.ma_cau_hoi_code = codes[i]));
            created.codes += list.length;
        }

        const rowErrors = clean.map((row) => {
            const list = [];
            const basicError = validateQuestion(row);
            if (basicError) list.push(basicError);
            else {
                const typeError = validateQuestionByType(row, row.dang_cau_hoi);
                if (typeError) list.push(typeError);
            }
            if (row.ma_cau_hoi_code.length > 100)
                list.push("Mã câu hỏi tối đa 100 ký tự.");
            return list;
        });

        const existingCodes = await findExistingCodes(connection, clean);
        const seenCodes = new Set();
        const linkIds = [
            ...new Set(
                clean
                    .map((row) => row.ma_lien_ket_chuong_cdr)
                    .filter((id) => Number.isInteger(id) && id > 0),
            ),
        ];
        const linkCourse = new Map();
        if (linkIds.length) {
            const [links] = await connection.query(
                "SELECT ma_lien_ket, ma_hoc_phan FROM chuong_chuan_dau_ra WHERE ma_lien_ket IN (?)",
                [linkIds],
            );
            links.forEach((link) =>
                linkCourse.set(
                    Number(link.ma_lien_ket),
                    Number(link.ma_hoc_phan),
                ),
            );
        }
        const existingContents = await findExistingContents(
            connection,
            clean.map((row) => row.ma_hoc_phan),
        );
        const seenContents = new Map();
        clean.forEach((row, index) => {
            if (!row.ma_hoc_phan || !row.noi_dung_cau_hoi) return;
            const contentKey = `${row.ma_hoc_phan}|${normalizeContent(row.noi_dung_cau_hoi)}`;
            if (existingContents.has(contentKey))
                rowErrors[index].push(
                    `Nội dung trùng với câu ${existingContents.get(contentKey)} đã có trong hệ thống.`,
                );
            if (seenContents.has(contentKey))
                rowErrors[index].push(
                    `Nội dung trùng với câu ${seenContents.get(contentKey)} trong dữ liệu nhập.`,
                );
            else seenContents.set(contentKey, row.ma_cau_hoi_code);
        });
        clean.forEach((row, index) => {
            if (!owned.has(row.ma_hoc_phan))
                rowErrors[index].push("Học phần không thuộc tài khoản của bạn.");
            const codeKey = row.ma_cau_hoi_code ? codeKeyOf(row) : "";
            if (codeKey) {
                if (seenCodes.has(codeKey))
                    rowErrors[index].push(
                        "Mã câu hỏi bị trùng trong dữ liệu nhập.",
                    );
                seenCodes.add(codeKey);
                if (existingCodes.has(codeKey))
                    rowErrors[index].push(
                        "Mã câu hỏi đã có trong học phần này.",
                    );
            }
            if (
                linkCourse.get(row.ma_lien_ket_chuong_cdr) !== row.ma_hoc_phan
            ) {
                rowErrors[index].push(
                    "Liên kết chương/chuẩn đầu ra không thuộc học phần đã chọn.",
                );
            }
        });

        const errors = [];
        clean.forEach((row, index) => {
            if (rowErrors[index].length) {
                errors.push({
                    index,
                    dong: row.dong,
                    dang_cau_hoi: row.dang_cau_hoi,
                    ma_cau_hoi_code: row.ma_cau_hoi_code,
                    loi: [...new Set(rowErrors[index])],
                });
            }
        });

        if (errors.length) {
            await connection.rollback();
            return res.status(400).json({
                success: false,
                message:
                    "Dữ liệu đã thay đổi hoặc có lỗi. Không có câu hỏi nào được nhập.",
                errors,
            });
        }

        for (const row of clean) {
            await connection.query(
                `INSERT INTO cau_hoi (
          ma_cau_hoi_code,
          ma_hoc_phan,
          ma_lien_ket_chuong_cdr,
          dang_cau_hoi,
          muc_do_kho,
          noi_dung_cau_hoi,
          cac_lua_chon,
          dap_an,
          giai_thich,
          trang_thai,
          nguoi_tao
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    row.ma_cau_hoi_code,
                    row.ma_hoc_phan,
                    row.ma_lien_ket_chuong_cdr,
                    row.dang_cau_hoi,
                    row.muc_do_kho,
                    row.noi_dung_cau_hoi,
                    row.cac_lua_chon == null
                        ? null
                        : JSON.stringify(row.cac_lua_chon),
                    JSON.stringify(row.dap_an),
                    row.giai_thich || null,
                    row.trang_thai,
                    req.session?.user?.ma_nguoi_dung ?? null,
                ],
            );
        }

        await connection.commit();

        const extra = [
            created.chapters ? `${created.chapters} chương` : "",
            created.outcomes ? `${created.outcomes} chuẩn đầu ra` : "",
            created.codes ? `${created.codes} mã câu hỏi` : "",
        ].filter(Boolean);
        res.status(201).json({
            success: true,
            message: `Nhập thành công ${clean.length} câu hỏi${extra.length ? `, tạo mới ${extra.join(" và ")}` : ""}. Ma trận đã được tổng hợp lại.`,
            imported: clean.length,
            created,
        });
    } catch (error) {
        if (connection) await connection.rollback();

        console.error("Lỗi nhập câu hỏi:", error.message);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Mã câu hỏi bị trùng. Không có câu hỏi nào được nhập.",
            });
        }

        if (error.code === "ER_NO_REFERENCED_ROW_2") {
            return res.status(400).json({
                success: false,
                message:
                    "Học phần hoặc liên kết chương/chuẩn đầu ra không hợp lệ.",
            });
        }

        res.status(500).json({
            success: false,
            message: "Không nhập được dữ liệu. Giao dịch đã được hoàn tác.",
        });
    } finally {
        if (connection) connection.release();
    }
});

// Thêm câu hỏi
// Gợi ý mã câu hỏi tiếp theo cho form thêm câu hỏi: GET /api/questions/next-code?courseId=
router.get("/next-code", async (req, res) => {
    const courseId = Number(req.query.courseId);
    if (!Number.isInteger(courseId) || courseId <= 0)
        return res.status(400).json({ success: false, message: "Chưa chọn học phần." });
    try {
        const [own] = await db.query(
            `SELECT ma_hoc_phan FROM hoc_phan WHERE ma_hoc_phan = ? AND ${scope.COURSE_FILTER("ma_hoc_phan")}`,
            [courseId, scope.uid(req)],
        );
        if (!own.length)
            return res.status(404).json({ success: false, message: "Không tìm thấy học phần." });
        // Đủ CĐR (liên kết) + loại hình + mức độ thì gợi ý mã theo BM02, chưa đủ thì mã chung
        const linkId = Number(req.query.linkId);
        const type = String(req.query.type || "");
        const level = String(req.query.level || "");
        let code;
        if (linkId > 0 && BM02_TYPE[type] && BM02_LEVEL[level]) {
            const outcomeCode = await outcomeCodeOfLink(db, linkId);
            [code] = await nextBm02Codes(db, courseId, [{ outcomeCode, type, level }]);
        } else {
            [code] = await nextQuestionCodes(db, courseId, 1);
        }
        res.json({ success: true, code });
    } catch (error) {
        console.error("Lỗi lấy mã câu hỏi tiếp theo:", error.message);
        res.status(500).json({ success: false, message: "Không lấy được mã câu hỏi." });
    }
});

router.post("/", async (req, res) => {
    try {
        const body = { ...req.body };
        // Mã câu hỏi luôn do hệ thống sinh theo BM02 (form không còn ô nhập mã)
        body.ma_cau_hoi_code = "";
        if (Number.isInteger(Number(body.ma_hoc_phan)) && Number(body.ma_hoc_phan) > 0) {
            const outcomeCode = await outcomeCodeOfLink(db, Number(body.ma_lien_ket_chuong_cdr));
            [body.ma_cau_hoi_code] = await nextBm02Codes(db, Number(body.ma_hoc_phan), [
                { outcomeCode, type: body.dang_cau_hoi, level: body.muc_do_kho },
            ]);
        }
        const validationError =
            validateQuestion(body) ||
            validateQuestionByType(
                { ...body, noi_dung_cau_hoi: String(body.noi_dung_cau_hoi || "") },
                body.dang_cau_hoi,
            );

        if (validationError) {
            return res.status(400).json({
                success: false,
                message: validationError,
            });
        }

        const duplicate = await findSameContent(
            db,
            Number(body.ma_hoc_phan),
            body.noi_dung_cau_hoi,
        );
        if (duplicate) {
            return res.status(409).json({
                success: false,
                message: `Nội dung trùng với câu ${duplicate.ma_cau_hoi_code} đã có trong học phần.`,
            });
        }

        const [result] = await db.query(
            `
      INSERT INTO cau_hoi (
        ma_cau_hoi_code,
        ma_hoc_phan,
        ma_lien_ket_chuong_cdr,
        dang_cau_hoi,
        muc_do_kho,
        noi_dung_cau_hoi,
        cac_lua_chon,
        dap_an,
        giai_thich,
        trang_thai,
        nguoi_tao
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
            [
                String(body.ma_cau_hoi_code).trim(),
                Number(body.ma_hoc_phan),
                Number(body.ma_lien_ket_chuong_cdr),
                body.dang_cau_hoi,
                body.muc_do_kho,
                String(body.noi_dung_cau_hoi).trim(),
                body.cac_lua_chon == null
                    ? null
                    : JSON.stringify(body.cac_lua_chon),
                JSON.stringify(body.dap_an),
                body.giai_thich || null,
                body.trang_thai || "HOAT_DONG",
                req.session?.user?.ma_nguoi_dung ?? null,
            ],
        );

        res.status(201).json({
            success: true,
            message: `Đã thêm câu hỏi ${body.ma_cau_hoi_code}.`,
            ma_cau_hoi: result.insertId,
            ma_cau_hoi_code: body.ma_cau_hoi_code,
        });
    } catch (error) {
        console.error("Lỗi thêm câu hỏi:", error.message);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Mã câu hỏi đã có trong học phần này.",
            });
        }

        if (error.code === "ER_NO_REFERENCED_ROW_2") {
            return res.status(400).json({
                success: false,
                message:
                    "Học phần hoặc liên kết chương/chuẩn đầu ra không hợp lệ.",
            });
        }

        res.status(500).json({
            success: false,
            message: "Không thêm được câu hỏi.",
        });
    }
});

// Cập nhật câu hỏi
router.put("/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                success: false,
                message: "Mã câu hỏi không hợp lệ.",
            });
        }

        const body = { ...req.body };
        /* Mã câu hỏi do hệ thống quản lý: giữ mã cũ; nếu đổi học phần / CĐR / loại hình / mức độ
           làm mã BM02 không còn khớp thì cấp mã BM02 mới cho đúng. */
        const [[current]] = await db.query(
            "SELECT ma_cau_hoi_code, ma_hoc_phan FROM cau_hoi WHERE ma_cau_hoi = ?",
            [id],
        );
        if (!current)
            return res.status(404).json({ success: false, message: "Không tìm thấy câu hỏi." });
        {
            body.ma_cau_hoi_code = current.ma_cau_hoi_code;
            const outcomeCode = await outcomeCodeOfLink(db, Number(body.ma_lien_ket_chuong_cdr));
            const prefix = bm02Prefix(outcomeCode, body.dang_cau_hoi, body.muc_do_kho);
            const sameCourse = Number(current.ma_hoc_phan) === Number(body.ma_hoc_phan);
            const stillFits =
                sameCourse && prefix &&
                String(current.ma_cau_hoi_code).toUpperCase().startsWith(prefix) &&
                BM02_SHAPE.test(current.ma_cau_hoi_code);
            if (prefix && !stillFits)
                [body.ma_cau_hoi_code] = await nextBm02Codes(db, Number(body.ma_hoc_phan), [
                    { outcomeCode, type: body.dang_cau_hoi, level: body.muc_do_kho },
                ]);
        }
        const validationError =
            validateQuestion(body) ||
            validateQuestionByType(
                { ...body, noi_dung_cau_hoi: String(body.noi_dung_cau_hoi || "") },
                body.dang_cau_hoi,
            );

        if (validationError) {
            return res.status(400).json({
                success: false,
                message: validationError,
            });
        }

        const [existing] = await db.query(
            "SELECT ma_cau_hoi FROM cau_hoi WHERE ma_cau_hoi = ?",
            [id],
        );

        if (!existing.length) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy câu hỏi.",
            });
        }

        const duplicate = await findSameContent(
            db,
            Number(body.ma_hoc_phan),
            body.noi_dung_cau_hoi,
            id,
        );
        if (duplicate) {
            return res.status(409).json({
                success: false,
                message: `Nội dung trùng với câu ${duplicate.ma_cau_hoi_code} đã có trong học phần.`,
            });
        }

        // Đề đã sinh/đã duyệt phải giữ nguyên nội dung cũ: chụp lại câu hỏi
        // cho những đề còn thiếu bản chụp TRƯỚC khi ghi nội dung mới.
        await backfillSnapshots(db, { questionId: id });

        await db.query(
            `
      UPDATE cau_hoi
      SET
        ma_cau_hoi_code = ?,
        ma_hoc_phan = ?,
        ma_lien_ket_chuong_cdr = ?,
        dang_cau_hoi = ?,
        muc_do_kho = ?,
        noi_dung_cau_hoi = ?,
        cac_lua_chon = ?,
        dap_an = ?,
        giai_thich = ?,
        trang_thai = ?
      WHERE ma_cau_hoi = ?
    `,
            [
                String(body.ma_cau_hoi_code).trim(),
                Number(body.ma_hoc_phan),
                Number(body.ma_lien_ket_chuong_cdr),
                body.dang_cau_hoi,
                body.muc_do_kho,
                String(body.noi_dung_cau_hoi).trim(),
                body.cac_lua_chon == null
                    ? null
                    : JSON.stringify(body.cac_lua_chon),
                JSON.stringify(body.dap_an),
                body.giai_thich || null,
                body.trang_thai || "HOAT_DONG",
                id,
            ],
        );

        res.json({
            success: true,
            message:
                body.ma_cau_hoi_code !== current.ma_cau_hoi_code
                    ? `Đã cập nhật câu hỏi; mã đổi từ ${current.ma_cau_hoi_code} thành ${body.ma_cau_hoi_code} cho khớp CĐR, loại hình và mức độ mới.`
                    : `Đã cập nhật câu hỏi ${body.ma_cau_hoi_code}.`,
        });
    } catch (error) {
        console.error("Lỗi cập nhật câu hỏi:", error.message);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Mã câu hỏi đã có trong học phần này.",
            });
        }

        if (error.code === "ER_NO_REFERENCED_ROW_2") {
            return res.status(400).json({
                success: false,
                message:
                    "Học phần hoặc liên kết chương/chuẩn đầu ra không hợp lệ.",
            });
        }

        res.status(500).json({
            success: false,
            message: "Không cập nhật được câu hỏi.",
        });
    }
});

// Đổi trạng thái hàng loạt: { ids: [..], trang_thai: "HOAT_DONG" | "NGUNG_HOAT_DONG" }
const BULK_STATUSES = ["HOAT_DONG", "NGUNG_HOAT_DONG"];
const BULK_MAX = 2000;
router.patch("/bulk-status", async (req, res) => {
    try {
        const { trang_thai } = req.body || {};
        const ids = [...new Set((Array.isArray(req.body?.ids) ? req.body.ids : [])
            .map(Number).filter((n) => Number.isInteger(n) && n > 0))];

        if (!BULK_STATUSES.includes(trang_thai)) {
            return res.status(400).json({ success: false, message: "Trạng thái không hợp lệ." });
        }
        if (!ids.length) {
            return res.status(400).json({ success: false, message: "Chưa chọn câu hỏi nào." });
        }
        if (ids.length > BULK_MAX) {
            return res.status(400).json({ success: false, message: `Mỗi lần chỉ đổi tối đa ${BULK_MAX} câu hỏi.` });
        }

        const [result] = await db.query(
            "UPDATE cau_hoi SET trang_thai = ? WHERE ma_cau_hoi IN (?) AND trang_thai <> ?",
            [trang_thai, ids, trang_thai],
        );

        const changed = result.affectedRows || 0;
        res.json({
            success: true,
            changed,
            message: changed
                ? `Đã ${trang_thai === "HOAT_DONG" ? "kích hoạt" : "ngừng hoạt động"} ${changed} câu hỏi.`
                : "Các câu hỏi đã chọn đã ở trạng thái này.",
        });
    } catch (error) {
        console.error("Lỗi đổi trạng thái hàng loạt:", error.message);
        res.status(500).json({ success: false, message: "Không đổi được trạng thái câu hỏi." });
    }
});

// Đổi trạng thái câu hỏi
router.patch("/:id/status", async (req, res) => {
    try {
        const id = Number(req.params.id);
        const { trang_thai } = req.body;

        if (!Number.isInteger(id) || id <= 0) {
            return res.status(400).json({
                success: false,
                message: "Mã câu hỏi không hợp lệ.",
            });
        }

        if (!STATUSES.includes(trang_thai)) {
            return res.status(400).json({
                success: false,
                message: "Trạng thái không hợp lệ.",
            });
        }

        const [result] = await db.query(
            "UPDATE cau_hoi SET trang_thai = ? WHERE ma_cau_hoi = ?",
            [trang_thai, id],
        );

        if (!result.affectedRows) {
            return res.status(404).json({
                success: false,
                message: "Không tìm thấy câu hỏi.",
            });
        }

        res.json({
            success: true,
            message: "Cập nhật trạng thái câu hỏi thành công.",
        });
    } catch (error) {
        console.error("Lỗi đổi trạng thái câu hỏi:", error.message);
        res.status(500).json({
            success: false,
            message: "Không đổi được trạng thái câu hỏi.",
        });
    }
});

module.exports = router;
module.exports.backfillSnapshots = backfillSnapshots;
