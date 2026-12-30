/* Kiểm thử expected–actual cho THUẬT TOÁN SINH ĐỀ (phiếu hướng dẫn mục 10), không cần MySQL.
   Chạy: node tests/exam-picker.test.js  (hoặc npm test)
   Bộ dữ liệu nhỏ, biết trước kết quả: ma trận 10 câu gồm 4 ô. */
const assert = require("assert");
const P = require("../lib/exam-picker");

let passed = 0;
function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`  ✓ ${name}`);
    } catch (err) {
        console.error(`  ✗ ${name}\n    ${err.message}`);
        process.exitCode = 1;
    }
}

/* Ngân hàng mẫu: ô (liên kết 1, Dễ) 8 câu; (1, TB) 6 câu; (2, TB) 4 câu; (2, Khó) 3 câu */
let nextId = 1;
const make = (linkId, difficulty, n, usage = 0) =>
    Array.from({ length: n }, () => ({
        id: nextId++,
        code: `Q${nextId}`,
        content: `Câu ${nextId}`,
        linkId,
        type: "NHIEU_LUA_CHON",
        difficulty,
        usageCount: usage,
        options: { A: "a", B: "b", C: "c", D: "d" },
        answer: { dap_an: "A" },
    }));
const bank = [...make(1, "DE", 8), ...make(1, "TRUNG_BINH", 6), ...make(2, "TRUNG_BINH", 4), ...make(2, "KHO", 3)];
const matrix = {
    cells: [
        { linkId: 1, type: "NHIEU_LUA_CHON", difficulty: "DE", requiredCount: 4 },
        { linkId: 1, type: "NHIEU_LUA_CHON", difficulty: "TRUNG_BINH", requiredCount: 3 },
        { linkId: 2, type: "NHIEU_LUA_CHON", difficulty: "TRUNG_BINH", requiredCount: 2 },
        { linkId: 2, type: "NHIEU_LUA_CHON", difficulty: "KHO", requiredCount: 1 },
    ],
};
const poolOf = (questions) => {
    const pool = new Map(matrix.cells.map((c) => [P.cellKey(c.linkId, c.type, c.difficulty), []]));
    questions.forEach((q) => pool.get(P.cellKey(q.linkId, q.type, q.difficulty))?.push(q));
    return pool;
};
const OPTS = { shuffleQuestions: true, shuffleOptions: true, preferLessUsed: true };
const ids = (exam) => exam.questions.map((q) => q.id);

console.log("Thuật toán sinh đề");
test("Sinh đề khi mọi ô đủ dữ liệu: đúng 10 câu, đúng số câu từng ô (expected = actual)", () => {
    const [exam] = P.generateExams(matrix, poolOf(bank), 1, OPTS, P.makeRng("seed-1"));
    assert.deepStrictEqual(P.checkExam(matrix, exam.questions), []);
    const actual = {};
    exam.questions.forEach((q) => (actual[`${q.linkId}|${q.difficulty}`] = (actual[`${q.linkId}|${q.difficulty}`] || 0) + 1));
    assert.deepStrictEqual(actual, { "1|DE": 4, "1|TRUNG_BINH": 3, "2|TRUNG_BINH": 2, "2|KHO": 1 });
});
test("Đề sinh ra không có câu trùng (chạy 200 seed khác nhau)", () => {
    for (let s = 0; s < 200; s++) {
        const [exam] = P.generateExams(matrix, poolOf(bank), 1, OPTS, P.makeRng(s));
        assert.strictEqual(new Set(ids(exam)).size, ids(exam).length);
    }
});
test("Cùng seed -> cùng đề, cùng thứ tự câu và phương án (tái lập được)", () => {
    const a = P.generateExams(matrix, poolOf(bank), 2, OPTS, P.makeRng("abc"));
    const b = P.generateExams(matrix, poolOf(bank), 2, OPTS, P.makeRng("abc"));
    assert.deepStrictEqual(a, b);
});
test("Sinh lại (seed khác) vẫn đúng ma trận", () => {
    const a = P.generateExams(matrix, poolOf(bank), 1, OPTS, P.makeRng("lan-1"))[0];
    const b = P.generateExams(matrix, poolOf(bank), 1, OPTS, P.makeRng("lan-2"))[0];
    assert.deepStrictEqual(P.checkExam(matrix, a.questions), []);
    assert.deepStrictEqual(P.checkExam(matrix, b.questions), []);
    assert.notDeepStrictEqual(ids(a), ids(b));
});
test("Nhiều mã đề đều đúng cùng blueprint; đủ câu thì 2 mã đề không chung câu nào", () => {
    const exams = P.generateExams(matrix, poolOf(bank), 2, OPTS, P.makeRng(7));
    exams.forEach((e) => assert.deepStrictEqual(P.checkExam(matrix, e.questions), []));
    const [a, b] = exams.map((e) => new Set(ids(e)));
    assert.strictEqual([...a].filter((id) => b.has(id)).length, 0);
});
test("Ô (2, Khó) chỉ có 3 câu: mã đề thứ 4 buộc phải dùng lại câu nhưng vẫn đúng ma trận", () => {
    const exams = P.generateExams(matrix, poolOf(bank), 4, OPTS, P.makeRng(9));
    exams.forEach((e) => assert.deepStrictEqual(P.checkExam(matrix, e.questions), []));
    const hard = exams.map((e) => e.questions.find((q) => q.difficulty === "KHO").id);
    assert.strictEqual(new Set(hard.slice(0, 3)).size, 3); // 3 mã đề đầu dùng 3 câu khó khác nhau
});
test("Ưu tiên câu ít dùng: luôn chọn câu có so_lan_su_dung nhỏ nhất trước", () => {
    const used = [...make(1, "DE", 4, 0), ...make(1, "DE", 4, 9), ...make(1, "TRUNG_BINH", 3), ...make(2, "TRUNG_BINH", 2), ...make(2, "KHO", 1)];
    const [exam] = P.generateExams(matrix, poolOf(used), 1, OPTS, P.makeRng(1));
    exam.questions.filter((q) => q.difficulty === "DE").forEach((q) => assert.strictEqual(q.usageCount, 0));
});
test("Đảo phương án: thứ tự mới là hoán vị A–D; phương án 'Tất cả đều đúng' giữ nguyên thứ tự", () => {
    const q = { type: "NHIEU_LUA_CHON", options: { A: "x", B: "y", C: "z", D: "w" } };
    const order = P.buildOptionOrder(q, true, P.makeRng(3));
    assert.deepStrictEqual([...order].sort(), ["A", "B", "C", "D"]);
    const fixed = { type: "NHIEU_LUA_CHON", options: { A: "x", B: "y", C: "z", D: "Tất cả đều đúng" } };
    assert.deepStrictEqual(P.buildOptionOrder(fixed, true, P.makeRng(3)), ["A", "B", "C", "D"]);
});
test("Kiểm tra lại trước khi lưu: phát hiện câu lặp và sai phân bố", () => {
    const [exam] = P.generateExams(matrix, poolOf(bank), 1, { ...OPTS, shuffleQuestions: false }, P.makeRng(2));
    const dup = [...exam.questions];
    dup[1] = dup[0]; // lặp câu, đồng thời thiếu 1 câu ở ô khác
    const errs = P.checkExam(matrix, dup);
    assert.ok(errs.some((e) => e.includes("lặp")));
    const wrong = exam.questions.slice(0, 9); // thiếu 1 câu
    assert.ok(P.checkExam(matrix, wrong).some((e) => e.includes("ma trận cần 10")));
});
test("usage_count: mỗi đề được duyệt có chứa câu thì +1 (2 mã đề chung 1 câu -> +2)", () => {
    const inc = P.usageIncrements([
        [1, 2, 3],
        [3, 4, 5],
    ]);
    assert.deepStrictEqual(Object.fromEntries(inc), { 1: 1, 2: 1, 3: 2, 4: 1, 5: 1 });
});

console.log("Cách B: 1 đề gốc + các mã đề hoán vị");
const setOf = (qs) => qs.map((q) => q.id).sort((x, y) => x - y).join(",");
test("Đề gốc đúng ma trận, xếp theo thứ tự ô, phương án giữ nguyên A-B-C-D", () => {
    const [base] = P.generateBaseAndVariants(matrix, poolOf(bank), 3, OPTS, P.makeRng("b1"));
    assert.ok(base.isBase);
    assert.deepStrictEqual(P.checkExam(matrix, base.questions), []);
    assert.deepStrictEqual(base.questions.map((q) => `${q.linkId}|${q.difficulty}`), [
        "1|DE", "1|DE", "1|DE", "1|DE", "1|TRUNG_BINH", "1|TRUNG_BINH", "1|TRUNG_BINH", "2|TRUNG_BINH", "2|TRUNG_BINH", "2|KHO",
    ]);
    assert.ok(base.questions.every((q) => q.optionOrder.join("") === "ABCD"));
});
test("Mọi mã đề cùng đúng bộ câu của đề gốc, không bản nào trùng thứ tự (100 seed × 5 mã đề)", () => {
    for (let s = 0; s < 100; s++) {
        const exams = P.generateBaseAndVariants(matrix, poolOf(bank), 5, OPTS, P.makeRng(`v${s}`));
        assert.strictEqual(exams.length, 6);
        const baseSet = setOf(exams[0].questions);
        exams.slice(1).forEach((e) => assert.strictEqual(setOf(e.questions), baseSet));
        const sigs = exams.map((e) => e.questions.map((q) => `${q.id}:${q.optionOrder.join("")}`).join("|"));
        assert.strictEqual(new Set(sigs).size, sigs.length);
    }
});
test("Đáp án theo vị trí giữa mọi cặp bản khác nhau >= 70% (100 seed)", () => {
    for (let s = 0; s < 100; s++) {
        const exams = P.generateBaseAndVariants(matrix, poolOf(bank), 4, OPTS, P.makeRng(`d${s}`));
        for (let i = 0; i < exams.length; i++)
            for (let j = i + 1; j < exams.length; j++)
                assert.ok(P.answerDiff(exams[i].questions, exams[j].questions) >= P.MIN_ANSWER_DIFF, `seed d${s}: bản ${i}-${j}`);
    }
});
test("Cùng seed -> cùng đề gốc và cùng các mã đề (tái lập được)", () => {
    const a = P.generateBaseAndVariants(matrix, poolOf(bank), 3, OPTS, P.makeRng("same"));
    const b = P.generateBaseAndVariants(matrix, poolOf(bank), 3, OPTS, P.makeRng("same"));
    assert.deepStrictEqual(a.map((e) => e.questions.map((q) => [q.id, q.optionOrder])), b.map((e) => e.questions.map((q) => [q.id, q.optionOrder])));
});

/* Ma trận BM04: ô theo CĐR × mức độ nhận MỌI loại hình (type "*") */
test("Ô ma trận BM04 nhận câu mọi loại hình (đề trộn chung, không chia phần)", () => {
    const gh = (linkId, difficulty, n) =>
        make(linkId, difficulty, n).map((q) => ({
            ...q,
            type: "GHEP_HOP",
            options: { cot_trai: { 1: "x", 2: "y", 3: "z" }, cot_phai: { a: "X", b: "Y", c: "Z" } },
            answer: { 1: "a", 2: "b", 3: "c" },
        }));
    const mixedBank = [...make(1, "DE", 3), ...gh(1, "DE", 3), ...make(2, "KHO", 2), ...gh(2, "KHO", 2)];
    const anyMatrix = {
        cells: [
            { linkId: 1, type: "*", difficulty: "DE", requiredCount: 5 },
            { linkId: 2, type: "*", difficulty: "KHO", requiredCount: 3 },
        ],
    };
    const pool = new Map(anyMatrix.cells.map((c) => [P.cellKey(c.linkId, "*", c.difficulty), []]));
    mixedBank.forEach((q) => pool.get(P.cellKey(q.linkId, "*", q.difficulty))?.push(q));
    for (let s = 0; s < 30; s++) {
        const exams = P.generateBaseAndVariants(anyMatrix, pool, 2, OPTS, P.makeRng(`mix${s}`));
        exams.forEach((e) => {
            assert.deepStrictEqual(P.checkExam(anyMatrix, e.questions), []);
        });
        assert.ok(exams[0].questions.some((q) => q.type === "GHEP_HOP"), `seed mix${s}: phải có câu ghép hợp`);
    }
});

console.log(`\n${passed} kiểm thử đạt${process.exitCode ? ", có kiểm thử LỖI" : ""}.`);
