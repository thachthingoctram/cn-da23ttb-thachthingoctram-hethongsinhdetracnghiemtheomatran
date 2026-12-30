/* lib/exam-picker.js — Thuật toán chọn câu cho đề thi (hàm thuần, không đụng CSDL)

   Dùng ở routes/sinhde.js và trong kiểm thử expected–actual (tests/exam-picker.test.js).

   Quy tắc chọn trong mỗi ô ma trận (chủ đề/chương × CĐR × dạng × mức độ):
     1. Ưu tiên câu CHƯA xuất hiện ở các mã đề khác trong cùng đợt sinh (giảm trùng giữa mã đề).
     2. Nếu bật "ưu tiên câu ít dùng": câu có so_lan_su_dung nhỏ hơn đứng trước.
     3. Hoà nhau thì xếp theo một số ngẫu nhiên lấy từ bộ sinh số có SEED,
        nên cùng seed + cùng dữ liệu luôn ra cùng một đề (tái lập được khi kiểm thử).
   Mỗi ô lấy đúng requiredCount câu khác nhau; một câu chỉ thuộc một ô nên đề không bao giờ trùng câu.
*/

const cellKey = (linkId, type, level) => `${linkId}|${type}|${level}`;

/* Bộ sinh số giả ngẫu nhiên mulberry32: cùng seed -> cùng dãy số */
function makeRng(seed) {
    let a = 0;
    const s = String(seed ?? "");
    for (let i = 0; i < s.length; i += 1) a = (Math.imul(a ^ s.charCodeAt(i), 2654435761) + i) >>> 0;
    return function rng() {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

/* Seed ngẫu nhiên khi người dùng không chỉ định (vẫn trả về để tái lập lại được) */
const randomSeed = () => String(Math.floor(Math.random() * 1e9));

function shuffle(list, rng = Math.random) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i -= 1) {
        const j = Math.floor(rng() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/* ---------------- Thứ tự phương án ---------------- */
/* Khóa các phương án có thể đảo: A/B/C/D (nhiều lựa chọn), các mệnh đề (đúng/sai),
   cột phải (ghép hợp). Điền khuyết không có gì để đảo. */
function optionKeysOf(q) {
    const o = q.options;
    if (!o || typeof o !== "object" || q.type === "DIEN_KHUYET") return [];
    if (q.type === "GHEP_HOP") return Object.keys(o.cot_phai || {});
    return Object.keys(o);
}

/* Phương án kiểu "Tất cả đều đúng", "Cả A và B" phụ thuộc vị trí nên không được đảo */
const POSITION_DEPENDENT =
    /(tất cả|đều đúng|đều sai|(đáp án|phương án|câu|ý) (ở )?trên|cả\s+[a-d]\s*(và|,|với)|không (đáp án|phương án|câu) nào)/i;

function buildOptionOrder(q, wantShuffle, rng = Math.random) {
    const keys = optionKeysOf(q);
    if (!keys.length) return null;
    if (!wantShuffle || keys.length < 2) return keys;
    if (q.type === "NHIEU_LUA_CHON" && keys.some((k) => POSITION_DEPENDENT.test(String(q.options[k] ?? "")))) {
        return keys;
    }
    return shuffle(keys, rng);
}

/* Giữ lại thứ tự client gửi lên nếu nó đúng là một hoán vị của các khóa phương án */
function sanitizeOptionOrder(q, order) {
    const keys = optionKeysOf(q);
    if (!keys.length) return null;
    if (
        Array.isArray(order) &&
        order.length === keys.length &&
        new Set(order.map(String)).size === keys.length &&
        order.every((k) => keys.includes(String(k)))
    ) {
        return order.map(String);
    }
    return keys;
}

function toClientQuestion(q, cell, optionOrder) {
    return {
        id: q.id,
        code: q.code,
        content: q.content,
        type: q.type,
        difficulty: q.difficulty,
        linkId: q.linkId,
        // Chương thật của câu (ô ma trận có thể gồm nhiều chương của cùng CĐR)
        chapterCode: q.chapterCode ?? cell?.chapterCode ?? "",
        chapterName: q.chapterName ?? cell?.chapterName ?? "",
        outcomeCode: cell?.outcomeCode ?? "",
        // Nhóm của ô ma trận: mã CĐR (thi kết thúc) hoặc mã chương (thi giữa kỳ)
        groupCode: cell?.groupCode ?? cell?.outcomeCode ?? "",
        options: q.options,
        answer: q.answer,
        usageCount: q.usageCount,
        optionOrder,
    };
}

/* ---------------- Chọn câu cho một mã đề ---------------- */
function pickExam(matrix, pool, batchUse, opts = {}, rng = Math.random) {
    const picked = [];
    matrix.cells.forEach((cell) => {
        const candidates = pool.get(cellKey(cell.linkId, cell.type, cell.difficulty)) || [];
        const ranked = candidates
            .map((q) => ({ q, r: rng() }))
            .sort(
                (a, b) =>
                    (batchUse.get(a.q.id) || 0) - (batchUse.get(b.q.id) || 0) ||
                    (opts.preferLessUsed ? a.q.usageCount - b.q.usageCount : 0) ||
                    a.r - b.r ||
                    Number(a.q.id) - Number(b.q.id),
            )
            .slice(0, cell.requiredCount);
        ranked.forEach(({ q }) => {
            batchUse.set(q.id, (batchUse.get(q.id) || 0) + 1);
            picked.push(toClientQuestion(q, cell, buildOptionOrder(q, opts.shuffleOptions, rng)));
        });
    });
    return opts.shuffleQuestions ? shuffle(picked, rng) : picked;
}

/* Sinh `count` mã đề cùng một ma trận */
function generateExams(matrix, pool, count, opts = {}, rng = Math.random) {
    const batchUse = new Map();
    const exams = [];
    for (let i = 0; i < count; i += 1) exams.push({ questions: pickExam(matrix, pool, batchUse, opts, rng) });
    return exams;
}

/* ---------------- Cách B: 1 đề gốc + các mã đề hoán vị ----------------
   Đề gốc: chọn 1 bộ câu theo ma trận (ưu tiên câu ít dùng nếu bật), xếp theo thứ tự ô ma trận
   (CĐR -> mức độ), phương án giữ nguyên thứ tự trong ngân hàng.
   Mã đề: CÙNG bộ câu của đề gốc, chỉ hoán vị thứ tự câu và/hoặc thứ tự phương án. Bảo đảm:
     - không có 2 bản (kể cả đề gốc) trùng hoàn toàn thứ tự câu + phương án;
     - đáp án theo vị trí câu khác nhau ít nhất MIN_ANSWER_DIFF giữa mọi cặp bản (thử lại tối đa
       VARIANT_ATTEMPTS lần; không đạt được thì lấy bản khác nhiều nhất). */
const MIN_ANSWER_DIFF = 0.7;
const VARIANT_ATTEMPTS = 300;

/* Đáp án hiển thị của một câu trong một bản đề (để so "chép theo vị trí") */
function displayedKey(q) {
    const order = q.optionOrder || [];
    if (q.type === "NHIEU_LUA_CHON") {
        const correct = String(q.answer?.dap_an ?? q.answer ?? "");
        const i = order.indexOf(correct);
        return i >= 0 ? "ABCDEFGH"[i] : correct;
    }
    return order.join(",");
}
const signatureOf = (questions) => questions.map((q) => `${q.id}:${(q.optionOrder || []).join(",")}`).join("|");
const answerSheet = (questions) => questions.map(displayedKey);
/* Tỉ lệ vị trí câu có đáp án hiển thị khác nhau giữa 2 bản */
function answerDiff(a, b) {
    const x = answerSheet(a);
    const y = answerSheet(b);
    if (!x.length) return 0;
    let diff = 0;
    for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) diff += 1;
    return diff / x.length;
}

// Thứ tự loại hình (I–IV), chỉ dùng để tham chiếu; đề KHÔNG chia phần theo loại hình
const TYPE_ORDER = ["NHIEU_LUA_CHON", "DUNG_SAI", "GHEP_HOP", "DIEN_KHUYET"];

function generateBaseAndVariants(matrix, pool, count, opts = {}, rng = Math.random) {
    const base = pickExam(
        matrix,
        pool,
        new Map(),
        { preferLessUsed: opts.preferLessUsed, shuffleQuestions: false, shuffleOptions: false },
        rng,
    );
    const done = [base];
    const signatures = new Set([signatureOf(base)]);
    const variants = [];
    for (let v = 0; v < count; v += 1) {
        let best = null;
        let bestScore = -1;
        for (let attempt = 0; attempt < VARIANT_ATTEMPTS; attempt += 1) {
            const ordered = opts.shuffleQuestions ? shuffle(base, rng) : base.slice();
            const cand = ordered.map((q) => ({
                ...q,
                optionOrder: opts.shuffleOptions ? buildOptionOrder(q, true, rng) : q.optionOrder,
            }));
            const sig = signatureOf(cand);
            if (signatures.has(sig)) continue;
            const score = Math.min(...done.map((d) => answerDiff(cand, d)));
            if (score > bestScore) {
                best = cand;
                bestScore = score;
            }
            if (score >= MIN_ANSWER_DIFF) break;
        }
        if (!best) break; // không còn hoán vị nào khác (đề quá ít câu / không trộn được)
        signatures.add(signatureOf(best));
        done.push(best);
        variants.push(best);
    }
    const exams = [{ label: "Đề gốc", isBase: true, questions: base }];
    variants.forEach((q, i) =>
        exams.push({
            label: `Mã đề ${String(i + 1).padStart(2, "0")}`,
            isBase: false,
            questions: q,
            // % vị trí có đáp án khác đề gốc / khác bản giống nhất
            answerDiffBase: Math.round(100 * answerDiff(q, base)),
            answerDiffMin: Math.round(100 * Math.min(...done.filter((d) => d !== q).map((d) => answerDiff(q, d)))),
        }),
    );
    return exams;
}

/* Kiểm tra một đề so với ma trận: không trùng câu, đúng tổng, đúng số câu từng ô.
   questions: [{ id, linkId, type, difficulty }]. Trả về danh sách lỗi (rỗng = đúng). */
function checkExam(matrix, questions) {
    const errors = [];
    const ids = questions.map((q) => String(q.id));
    if (new Set(ids).size !== ids.length) errors.push("Đề có câu bị lặp.");
    const total = matrix.cells.reduce((s, c) => s + Number(c.requiredCount), 0);
    if (questions.length !== total) errors.push(`Đề có ${questions.length} câu, ma trận cần ${total} câu.`);
    const have = new Map();
    // Ô ma trận BM04 nhận mọi loại hình (type "*"): so theo CĐR × mức độ
    const anyType = matrix.cells.some((c) => c.type === "*");
    questions.forEach((q) => {
        const k = cellKey(q.linkId, anyType ? "*" : q.type, q.difficulty);
        have.set(k, (have.get(k) || 0) + 1);
    });
    matrix.cells.forEach((c) => {
        const k = cellKey(c.linkId, c.type, c.difficulty);
        const got = have.get(k) || 0;
        if (got !== Number(c.requiredCount)) errors.push(`Ô ${k}: cần ${c.requiredCount} câu, đề có ${got}.`);
        have.delete(k);
    });
    have.forEach((n, k) => errors.push(`${n} câu thuộc ô ${k} không có trong ma trận.`));
    return errors;
}

/* Quy tắc usage_count: mỗi đề ĐƯỢC DUYỆT VÀ LƯU có chứa câu thì +1 cho câu đó
   (xem trước / sinh lại không tính). exams: [[questionId,...], ...] -> Map(id -> số lần cộng) */
function usageIncrements(exams) {
    const inc = new Map();
    exams.forEach((ids) => new Set(ids.map(String)).forEach((id) => inc.set(id, (inc.get(id) || 0) + 1)));
    return inc;
}

module.exports = {
    TYPE_ORDER,
    usageIncrements,
    cellKey,
    makeRng,
    randomSeed,
    shuffle,
    optionKeysOf,
    buildOptionOrder,
    sanitizeOptionOrder,
    toClientQuestion,
    pickExam,
    generateExams,
    generateBaseAndVariants,
    answerDiff,
    displayedKey,
    MIN_ANSWER_DIFF,
    checkExam,
};
