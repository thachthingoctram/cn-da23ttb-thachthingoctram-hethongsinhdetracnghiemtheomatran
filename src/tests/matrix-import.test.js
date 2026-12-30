/* Kiểm thử expected–actual cho đọc file ma trận và đối chiếu danh mục (không cần MySQL).
   Chạy: node tests/matrix-import.test.js */
const assert = require("assert");
const XLSX = require("xlsx");
const matrixFile = require("../lib/matrix-file");
const { _test } = require("../routes/admin-matran");
const fs = require("fs");
const path = require("path");
const wordMatrix = require("../lib/word-matrix");
const fixture = (name) => fs.readFileSync(path.join(__dirname, "fixtures", name));

let passed = 0;
function test(name, fn) {
    return Promise.resolve()
        .then(fn)
        .then(() => {
            passed++;
            console.log(`  ✓ ${name}`);
        })
        .catch((err) => {
            console.error(`  ✗ ${name}\n    ${err.message}`);
            process.exitCode = 1;
        });
}

/* Tạo file .xlsx từ mảng 2 chiều */
const xlsx = (aoa) =>
    XLSX.write({ SheetNames: ["MaTran"], Sheets: { MaTran: XLSX.utils.aoa_to_sheet(aoa) } }, { type: "buffer", bookType: "xlsx" });
const head = (total = 6, duration = 30, code = "LTW") => [
    ["MA TRẬN ĐỀ THI"],
    ["TRẮC NGHIỆM TRÊN MÁY TÍNH"],
    ["Mã học phần:", code],
    ["Tên ma trận:", "Giữa kỳ"],
    ["Số lượng câu hỏi:", total, "câu"],
    ["Thời gian (phút):", duration, "phút"],
    [],
    ["STT", "Mã chương", "Tên chương", "Mã CĐR", "Nội dung chuẩn đầu ra (CĐR)", "Dễ", "TB", "Khó", "Tổng cộng"],
];

/* CSDL giả: học phần LTW có CH01 (A, B), CH02 (C) và vài câu hỏi */
function fakeConn() {
    const chapters = [
        { id: 1, code: "CH01", name: "HTML", status: "HOAT_DONG" },
        { id: 2, code: "CH02", name: "JS", status: "HOAT_DONG" },
        { id: 3, code: "CH09", name: "Cũ", status: "NGUNG_HOAT_DONG" },
    ];
    const outcomes = [
        { id: 10, code: "A", content: "Nội dung A", status: "HOAT_DONG" },
        { id: 11, code: "B", content: "Nội dung B", status: "HOAT_DONG" },
        { id: 12, code: "C", content: "Nội dung C", status: "HOAT_DONG" },
    ];
    const links = [
        { id: 100, chapterId: 1, outcomeId: 10 },
        { id: 101, chapterId: 1, outcomeId: 11 },
        { id: 102, chapterId: 2, outcomeId: 12 },
        { id: 103, chapterId: 2, outcomeId: 11 },
    ];
    const counts = [
        { linkId: 100, level: "DE", n: 5 },
        { linkId: 100, level: "TRUNG_BINH", n: 1 },
        { linkId: 102, level: "KHO", n: 2 },
    ];
    return {
        async query(sql) {
            if (sql.includes("FROM chuong_kien_thuc")) return [chapters];
            if (sql.includes("FROM chuan_dau_ra")) return [outcomes];
            if (sql.includes("FROM chuong_chuan_dau_ra")) return [links];
            if (sql.includes("FROM cau_hoi")) return [counts];
            throw new Error(`SQL không mong đợi: ${sql}`);
        },
    };
}
const COURSE = { id: 1, code: "LTW", name: "Lập trình Web", status: "HOAT_DONG" };
const analyze = (aoa, course = COURSE) => _test.analyze(fakeConn(), course, { buffer: xlsx(aoa), originalname: "mt.xlsx" });
const messages = (r) => r.errors.map((e) => e.message).join(" | ");

(async () => {
    console.log("Đọc file ma trận");
    await test("Mẫu Word BM04 gốc của khoa (.doc) chưa điền -> báo thiếu số câu, thời gian, dòng", () => {
        const r = matrixFile.parseMatrixFile(fixture("BM04_mau_goc.doc"), "BM04.doc");
        assert.deepStrictEqual(r.errors.map((e) => e.column), ["Số lượng câu hỏi", "Thời gian", null]);
        assert.strictEqual(r.rows.length, 0);
    });
    for (const f of ["BM04_da_dien.docx", "BM04_da_dien.doc"]) {
        await test(`Mẫu Word đã điền (${f}) -> đọc đúng thông tin chung và số câu từng CĐR`, () => {
            const r = matrixFile.parseMatrixFile(fixture(f), f);
            assert.deepStrictEqual(r.errors, []);
            assert.strictEqual(r.info.courseName, "Lập trình Web");
            assert.strictEqual(r.info.totalQuestions, 6);
            assert.strictEqual(r.info.durationMinutes, 30);
            assert.strictEqual(r.info.classCode, "DA22TTA");
            // Dòng mẫu B, D, E, F không phân câu nào -> bỏ qua
            assert.deepStrictEqual(r.rows.map((x) => [x.rowNo, x.outcomeCode, x.counts]), [
                [1, "A", { DE: 3, TRUNG_BINH: 1, KHO: 0 }],
                [2, "C", { DE: 0, TRUNG_BINH: 0, KHO: 2 }],
            ]);
        });
    }
    await test("File mẫu Word tải về: điền sẵn Môn học và đúng các CĐR của học phần", () => {
        const buf = wordMatrix.buildWordTemplate({
            course: { code: "LTW", name: "Lập trình Web" },
            rows: [
                { outcomeCode: "A", outcomeContent: "Nội dung A" },
                { outcomeCode: "B", outcomeContent: "Nội dung B & C" },
            ],
        });
        const grid = wordMatrix.readWordGrid(buf, "docx");
        assert.ok(grid.some((row) => row[0] === "Môn học: Lập trình Web (LTW)"));
        const data = grid.filter((row) => /^\d+$/.test(row[0]) && row.length === 7);
        assert.deepStrictEqual(data.map((row) => row.slice(0, 3)), [["1", "A", "Nội dung A"], ["2", "B", "Nội dung B & C"]]);
    });
    await test("Analyze file Word: dùng chương duy nhất của CĐR, không lỗi", async () => {
        const r = await _test.analyze(fakeConn(), COURSE, { buffer: fixture("BM04_da_dien.docx"), originalname: "mt.docx" });
        assert.deepStrictEqual(r.errors, []);
        assert.deepStrictEqual(r.rows.map((x) => x.chapterCode), ["CH01", "CH02"]);
        assert.strictEqual(r.info.name, "Ma trận LTW – 6 câu – 30 phút");
    });
    await test("Dòng của file Word được đánh số theo STT trong bảng", () => {
        const r = matrixFile.parseMatrixFile(fixture("BM04_da_dien.docx"), "x.docx");
        assert.ok(r.rows.every((x) => typeof x.rowNo === "number"));
    });
    await test("Mẫu gốc của khoa (chỉ có CĐR, tiêu đề 2 tầng, dòng 1-2-3) đọc đúng", () => {
        const r = matrixFile.parseMatrixFile(
            xlsx([
                ["MA TRẬN ĐỀ THI"],
                ["Môn học:", "Tin học"],
                ["Số lượng câu hỏi:", 6, "câu", "Thời gian:", 30, "phút"],
                ["STT", "Mã CĐR", "Nội dung chuẩn đầu ra (CĐR)", "Số lượng câu hỏi TN và Mức trí năng", "", "", "Tổng cộng"],
                ["", "", "", "Dễ", "TB", "Khó"],
                ["", "", "", 1, 2, 3],
                [1, "A", "Mô tả", 2, 1, 0, 3],
                [2, "B", "", 1, 1, 1, 3],
                ["", "", "Tổng cộng", 3, 2, 1, 6],
                ["", "KHOA …", "", "", "BỘ MÔN"],
            ]),
            "khoa.xlsx",
        );
        assert.deepStrictEqual(r.errors, []);
        assert.strictEqual(r.sum, 6);
        assert.strictEqual(r.info.durationMinutes, 30);
    });
    await test("CSV cùng bố cục đọc được", () => {
        const csv = "Mã học phần:,LTW\nSố lượng câu hỏi:,3\nThời gian (phút):,15\nSTT,Mã chương,Mã CĐR,Dễ,TB,Khó\n1,CH01,A,2,1,0\n";
        const r = matrixFile.parseMatrixFile(Buffer.from("﻿" + csv), "mt.csv");
        assert.deepStrictEqual(r.errors, []);
        assert.strictEqual(r.sum, 3);
    });
    await test("Số câu âm / thập phân / chữ bị báo theo dòng và cột", () => {
        const r = matrixFile.parseMatrixFile(xlsx([...head(), [1, "CH01", "", "A", "", -1, 1.5, "x"]]), "a.xlsx");
        const cols = r.errors.filter((e) => e.row === 9).map((e) => e.column);
        assert.deepStrictEqual(cols, ["Dễ", "TB", "Khó"]);
    });
    await test("Tổng các ô khác Số lượng câu hỏi -> lỗi", () => {
        const r = matrixFile.parseMatrixFile(xlsx([...head(10), [1, "CH01", "", "A", "", 2, 1, 0]]), "a.xlsx");
        assert.match(messages(r), /Tổng số câu trong các ô \(3\) phải bằng số lượng câu hỏi của đề \(10\)/);
    });
    await test("Cột Tổng cộng của dòng sai -> lỗi", () => {
        const r = matrixFile.parseMatrixFile(xlsx([...head(3), [1, "CH01", "", "A", "", 2, 1, 0, 4]]), "a.xlsx");
        assert.match(messages(r), /Tổng cộng của dòng ghi 4/);
    });
    await test("Thiếu cột Mã CĐR -> báo không tìm thấy bảng", () => {
        const r = matrixFile.parseMatrixFile(xlsx([["STT", "Mã chương", "Dễ", "TB", "Khó"]]), "a.xlsx");
        assert.match(messages(r), /Mã CĐR/);
    });

    console.log("Đối chiếu danh mục học phần");
    await test("File hợp lệ: không lỗi, tạo mới chương CH03 và CĐR D, KHÔNG kiểm tra đủ câu", async () => {
        const r = await analyze([
            ...head(9),
            [1, "CH01", "", "A", "", 3, 1, 0],
            [2, "CH02", "", "C", "", 0, 0, 2],
            [3, "CH03", "CSS", "D", "Dàn trang", 1, 1, 1],
        ]);
        assert.deepStrictEqual(r.errors, []);
        assert.strictEqual(r.summary.newChapters, 1);
        assert.strictEqual(r.summary.newOutcomes, 1);
        // CH03-D chưa có câu nào nhưng import không báo: đủ câu do trang Sinh đề kiểm tra
        assert.deepStrictEqual(r.warnings, []);
    });
    await test("Mã mới nhưng thiếu Tên chương / Nội dung CĐR -> lỗi", async () => {
        const r = await analyze([...head(1), [1, "CH05", "", "Z", "", 1, 0, 0]]);
        assert.match(messages(r), /Chương CH05 chưa có/);
        assert.match(messages(r), /CĐR Z chưa có/);
    });
    await test("Không ghi Mã chương: CĐR A chỉ thuộc CH01 -> tự dùng CH01", async () => {
        const r = await analyze([...head(2), [1, "", "", "A", "", 2, 0, 0]]);
        assert.deepStrictEqual(r.errors, []);
        assert.strictEqual(r.rows[0].chapterCode, "CH01");
    });
    await test("Ma trận tính theo CĐR: CĐR B thuộc 2 chương vẫn hợp lệ, đếm câu của cả 2 chương", async () => {
        const r = await analyze([...head(2), [1, "", "", "B", "", 2, 0, 0]]);
        assert.deepStrictEqual(r.errors, []);
        assert.strictEqual(r.rows[0].chapterName, "HTML, JS");
    });
    await test("Import không cảnh báo thiếu câu dù ngân hàng chưa có câu nào", async () => {
        const r = await analyze([...head(20), [1, "", "", "C", "", 10, 5, 5]]);
        assert.deepStrictEqual(r.errors, []);
        assert.deepStrictEqual(r.warnings, []);
    });
    await test("CĐR mới không có chương -> tạm gắn chương \"Chưa phân chương\" (không lỗi)", async () => {
        const r = await analyze([...head(1), [1, "", "", "F", "Nội dung F", 1, 0, 0]]);
        assert.deepStrictEqual(r.errors, []);
        assert.strictEqual(r.rows[0].chapterCode, "LTW_CHUNG");
        assert.strictEqual(r.summary.newChapters, 1);
        assert.strictEqual(r.rows[0].chapterName, "Chưa phân chương");
    });
    await test("Một CĐR xuất hiện 2 dòng -> lỗi (mỗi CĐR một dòng)", async () => {
        const r = await analyze([...head(3), [1, "CH01", "", "A", "", 2, 0, 0], [2, "", "", "a", "", 1, 0, 0]]);
        assert.match(messages(r), /CĐR A bị lặp/);
    });
    await test("Chương đã ngừng hoạt động -> lỗi", async () => {
        const r = await analyze([...head(1), [1, "CH09", "", "A", "", 1, 0, 0]]);
        assert.match(messages(r), /CH09 đang ngừng hoạt động/);
    });
    await test("Mã học phần trong file khác học phần đã chọn -> lỗi", async () => {
        const r = await analyze([...head(1, 30, "CSDL"), [1, "CH01", "", "A", "", 1, 0, 0]]);
        assert.match(messages(r), /File ghi mã học phần "CSDL"/);
    });
    await test("Học phần ngừng hoạt động -> không import được", async () => {
        const r = await analyze([...head(1), [1, "CH01", "", "A", "", 1, 0, 0]], { ...COURSE, status: "NGUNG_HOAT_DONG" });
        assert.match(messages(r), /ngừng hoạt động/);
    });
    await test("CĐR mới phải theo mẫu của khoa A, B, C… (CDR9 -> lỗi, e -> tạo E)", async () => {
        const bad = await analyze([...head(1), [1, "CH01", "", "CDR9", "Mới", 1, 0, 0]]);
        assert.match(messages(bad), /chữ cái in hoa/);
        const ok = await analyze([...head(1), [1, "CH01", "", "e", "Mới", 1, 0, 0]]);
        assert.deepStrictEqual(ok.errors, []);
        assert.strictEqual(ok.summary.newOutcomes, 1);
    });
    await test("Gợi ý mã CĐR tiếp theo: A, B, D -> C; Z -> AA", () => {
        const oc = require("../lib/outcome-code");
        assert.strictEqual(oc.nextOutcomeCode(["A", "b", "D"]), "C");
        assert.strictEqual(oc.codeAt(27), "AA");
        assert.ok(oc.isOutcomeCode("ab") && !oc.isOutcomeCode("CDR1"));
    });
    await test("Tên ma trận trống -> tự đặt theo mã học phần", async () => {
        const aoa = head(1);
        aoa[3] = ["Tên ma trận:", ""];
        const r = await analyze([...aoa, [1, "CH01", "", "A", "", 1, 0, 0]]);
        assert.strictEqual(r.info.name, "Ma trận LTW – 1 câu – 30 phút");
    });
    await test("Xuất file rồi đọc lại cho đúng số câu từng ô", () => {
        const rows = [
            { chapterCode: "CH01", chapterName: "HTML", outcomeCode: "A", outcomeContent: "x", counts: { DE: 2, TRUNG_BINH: 1, KHO: 0 } },
            { chapterCode: "CH02", chapterName: "JS", outcomeCode: "C", outcomeContent: "y", counts: { DE: 0, TRUNG_BINH: 0, KHO: 3 } },
        ];
        const buf = matrixFile.buildExport(
            { courseCode: "LTW", courseName: "Web", name: "GK", totalQuestions: 6, durationMinutes: 20, questionType: "NHIEU_LUA_CHON" },
            rows,
        );
        const r = matrixFile.parseMatrixFile(buf, "x.xlsx");
        assert.deepStrictEqual(r.errors, []);
        assert.deepStrictEqual(r.rows.map((x) => x.counts), rows.map((x) => x.counts));
    });

    console.log(`\n${passed} kiểm thử đạt${process.exitCode ? ", có kiểm thử LỖI" : ""}.`);
})();
