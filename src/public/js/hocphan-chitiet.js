/* hocphan-chitiet.js — Trang chi tiết học phần (/hocphan-chitiet.html?id=)
   API: GET /api/hocphan/:id/chi-tiet
   Hiển thị đầy đủ: thông tin chung, số chương, CĐR (kèm chương), số câu hỏi theo CĐR / chương
   và mức độ, dạng câu hỏi, ma trận đang áp dụng, đề đã duyệt gần đây. */
(function () {
    const $ = (id) => document.getElementById(id);
    const esc = (v = "") =>
        String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const num = (n) => Number(n || 0).toLocaleString("vi-VN");
    const cellNum = (n) => (Number(n) ? num(n) : '<span class="cd-zero">0</span>');
    const chips = (list) =>
        list && list.length ? list.map((c) => `<span class="cd-chip">${esc(c)}</span>`).join("") : '<span class="cd-muted">—</span>';
    const fmtDate = (v) => {
        if (!v) return "—";
        const d = new Date(v);
        return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
    };
    const TYPE_TEXT = { NHIEU_LUA_CHON: "Nhiều lựa chọn", DUNG_SAI: "Đúng / Sai", GHEP_HOP: "Ghép hợp", DIEN_KHUYET: "Điền khuyết" };
    const off = (status) => status !== "HOAT_DONG";

    function fail(message) {
        $("cdName").textContent = "Không xem được học phần";
        $("cdAlert").innerHTML = `<div class="alert alert-warning">${esc(message)} <a href="/hocphan.html">Quay lại danh sách học phần</a>.</div>`;
        ["outcomeBody", "chapterBody"].forEach((id) => ($(id).innerHTML = ""));
    }

    function levelCells(lv, total) {
        return `<td class="num">${cellNum(lv.DE)}</td><td class="num">${cellNum(lv.TRUNG_BINH)}</td><td class="num">${cellNum(lv.KHO)}</td><td class="num"><strong>${num(total)}</strong></td>`;
    }

    function render(d) {
        const c = d.course;
        const q = d.questions;
        document.title = `${c.ma_hoc_phan_code} – ${c.ten_hoc_phan} | QuizMatrix`;
        $("cdCode").textContent = c.ma_hoc_phan_code;
        $("cdName").textContent = c.ten_hoc_phan;
        $("cdDesc").textContent = c.mo_ta || "";
        $("cdMeta").innerHTML = `
            <span class="cd-pill"><i class="bi bi-building"></i>${esc(c.ten_don_vi || "Chưa phân công đơn vị")}</span>
            <span class="cd-pill ${off(c.trang_thai) ? "is-off" : ""}"><i class="bi bi-circle-fill" style="font-size:.5rem"></i>${off(c.trang_thai) ? "Ngừng hoạt động" : "Hoạt động"}</span>`;

        const cta = $("cdGenerate");
        if (cta) {
            cta.classList.toggle("d-none", !d.matrices.length);
            if (d.matrices.length) cta.href = `/sinhde.html?matrixId=${encodeURIComponent(d.matrices[0].id)}`;
        }

        $("stChapters").textContent = num(d.chapters.length);
        $("stOutcomes").textContent = num(d.outcomes.length);
        $("stQuestions").textContent = num(q.active);
        $("stLevels").textContent = `${num(q.byLevel.DE)} · ${num(q.byLevel.TRUNG_BINH)} · ${num(q.byLevel.KHO)}`;
        $("stMatrices").textContent = num(d.matrices.length);
        $("stExams").textContent = num(d.examCount);

        // Chuẩn đầu ra × mức độ
        const sum = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        let total = 0;
        $("outcomeBody").innerHTML = d.outcomes.length
            ? d.outcomes
                  .map((o) => {
                      ["DE", "TRUNG_BINH", "KHO"].forEach((l) => (sum[l] += o.byLevel[l]));
                      total += o.questionCount;
                      return `<tr class="${off(o.status) ? "cd-muted" : ""}">
                        <td><span class="catalog-code">${esc(o.code)}</span></td>
                        <td>${esc(o.content)}${off(o.status) ? " <small>(ngừng)</small>" : ""}</td>
                        <td>${chips(o.chapters)}</td>
                        ${levelCells(o.byLevel, o.questionCount)}</tr>`;
                  })
                  .join("")
            : '<tr><td colspan="7" class="cd-empty">Chưa có chuẩn đầu ra. CĐR được tạo khi quản trị viên import ma trận đề hoặc ngân hàng câu hỏi.</td></tr>';
        $("outcomeFoot").innerHTML = d.outcomes.length
            ? `<tr><td colspan="3">Tổng cộng</td>${levelCells(sum, total)}</tr>`
            : "";

        // Chương
        $("chapterBody").innerHTML = d.chapters.length
            ? d.chapters
                  .map(
                      (ch) => `<tr class="${off(ch.status) ? "cd-muted" : ""}">
                        <td><span class="catalog-code">${esc(ch.code)}</span></td>
                        <td>${esc(ch.name)}${off(ch.status) ? " <small>(ngừng)</small>" : ""}</td>
                        <td>${chips(ch.outcomes)}</td>
                        ${levelCells(ch.byLevel, ch.questionCount)}</tr>`,
                  )
                  .join("")
            : '<tr><td colspan="7" class="cd-empty">Chưa có chương.</td></tr>';

        // Tổng dòng cho bảng chương
        const chSum = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        let chTotal = 0;
        d.chapters.forEach((ch) => {
            ["DE", "TRUNG_BINH", "KHO"].forEach((l) => (chSum[l] += ch.byLevel[l]));
            chTotal += ch.questionCount;
        });
        $("chapterFoot").innerHTML = d.chapters.length
            ? `<tr><td colspan="3">Tổng cộng</td>${levelCells(chSum, chTotal)}</tr>`
            : "";

        // Bộ lọc chương cho danh sách câu hỏi
        $("qChapter").innerHTML =
            '<option value="">Tất cả chương</option>' +
            d.chapters.map((ch) => `<option value="${esc(ch.code)}">${esc(ch.code)} – ${esc(ch.name)}</option>`).join("");
    }

    /* ---------------- Danh sách câu hỏi ---------------- */
    const LEVEL_TEXT = { DE: "Dễ", TRUNG_BINH: "Trung bình", KHO: "Khó" };
    const PAGE = 20;
    const qState = { all: [], shown: PAGE };

    function filteredQuestions() {
        const kw = $("qSearch").value.trim().toLowerCase();
        const ch = $("qChapter").value;
        const lv = $("qLevel").value;
        return qState.all.filter(
            (q) =>
                (!ch || q.ma_chuong_code === ch) &&
                (!lv || q.muc_do_kho === lv) &&
                (!kw ||
                    String(q.ma_cau_hoi_code).toLowerCase().includes(kw) ||
                    String(q.noi_dung_cau_hoi).toLowerCase().includes(kw)),
        );
    }

    function renderQuestions() {
        const list = filteredQuestions();
        const page = list.slice(0, qState.shown);
        $("qCount").textContent = num(qState.all.length);
        $("qBody").innerHTML = page.length
            ? page
                  .map(
                      (q) => `<tr class="${q.trang_thai !== "HOAT_DONG" ? "cd-muted" : ""}">
                        <td><span class="catalog-code">${esc(q.ma_cau_hoi_code)}</span></td>
                        <td><div class="cd-qtext">${esc(q.noi_dung_cau_hoi)}</div></td>
                        <td><span class="cd-chip">${esc(q.ma_chuong_code || "")}</span> <span class="cd-chip">${esc(q.ma_chuan_code || "")}</span></td>
                        <td><span class="cd-lv lv-${esc(q.muc_do_kho)}">${esc(LEVEL_TEXT[q.muc_do_kho] || q.muc_do_kho)}</span></td>
                        <td class="num">${num(q.so_lan_su_dung)}</td></tr>`,
                  )
                  .join("")
            : `<tr><td colspan="5" class="cd-empty">${qState.all.length ? "Không có câu hỏi phù hợp bộ lọc." : "Học phần chưa có câu hỏi."}</td></tr>`;
        $("qShown").textContent = list.length ? `Hiển thị ${num(page.length)} / ${num(list.length)} câu` : "";
        $("qMore").classList.toggle("d-none", page.length >= list.length);
    }

    async function loadQuestions(id) {
        try {
            const res = await fetch(`/api/questions?hoc_phan=${encodeURIComponent(id)}`, { credentials: "same-origin" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success) throw new Error(data.message || "Không tải được câu hỏi.");
            qState.all = (data.questions || []).sort((a, b) =>
                String(a.ma_cau_hoi_code).localeCompare(String(b.ma_cau_hoi_code), "vi", { numeric: true }),
            );
            renderQuestions();
        } catch (err) {
            $("qBody").innerHTML = `<tr><td colspan="5" class="cd-empty">${esc(err.message)}</td></tr>`;
        }
    }

    ["qSearch", "qChapter", "qLevel"].forEach((id) =>
        $(id).addEventListener(id === "qSearch" ? "input" : "change", () => {
            qState.shown = PAGE;
            renderQuestions();
        }),
    );
    $("qMore").addEventListener("click", () => {
        qState.shown += PAGE;
        renderQuestions();
    });

    /* Tab Theo chương / Theo CĐR */
    document.querySelectorAll("[data-cd-tab]").forEach((btn) =>
        btn.addEventListener("click", () => {
            document.querySelectorAll("[data-cd-tab]").forEach((b) => b.setAttribute("aria-selected", String(b === btn)));
            document
                .querySelectorAll("[data-cd-pane]")
                .forEach((p) => p.classList.toggle("d-none", p.dataset.cdPane !== btn.dataset.cdTab));
        }),
    );

    async function load() {
        const id = Number(new URLSearchParams(location.search).get("id"));
        if (!Number.isInteger(id) || id <= 0) return fail("Thiếu mã học phần.");
        try {
            const res = await fetch(`/api/hocphan/${id}/chi-tiet`, { credentials: "same-origin" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success) return fail(data.message || "Không tải được chi tiết học phần.");
            render(data);
            loadQuestions(id);
        } catch (err) {
            fail(err.message);
        }
    }
    load();
})();
