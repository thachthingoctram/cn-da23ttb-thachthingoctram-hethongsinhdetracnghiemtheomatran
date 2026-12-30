/* lib/outcome-code.js — Mã chuẩn đầu ra (CĐR) theo mẫu của khoa: chữ cái in hoa A, B, C, …
   (BM04 ma trận đề thi, BM02 bộ câu hỏi: "A: khối kiến thức CĐR 1", "B: … CĐR 2").
   Sau Z là AA, AB, … (tối đa 2 chữ cái). Mã duy nhất trong từng học phần. */
const PATTERN = /^[A-Z]{1,2}$/;
const RULE = "Mã CĐR là chữ cái in hoa theo mẫu của khoa: A, B, C, … (sau Z là AA, AB, …).";

const normalize = (code) => String(code ?? "").trim().toUpperCase();
const isOutcomeCode = (code) => PATTERN.test(normalize(code));

/* Số thứ tự 1, 2, … -> A, B, …, Z, AA, AB, … */
function codeAt(n) {
    let s = "";
    for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
    return s;
}

/* Mã chữ cái đầu tiên chưa dùng trong danh sách mã đang có */
function nextOutcomeCode(existing = []) {
    const used = new Set(existing.map(normalize));
    for (let n = 1; n <= 702; n++) if (!used.has(codeAt(n))) return codeAt(n);
    return null;
}

module.exports = { PATTERN, RULE, normalize, isOutcomeCode, codeAt, nextOutcomeCode };
