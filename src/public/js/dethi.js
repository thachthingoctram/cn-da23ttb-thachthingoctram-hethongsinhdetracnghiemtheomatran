/* =====================================================================
   exam-manage.js — Trang Quản lý đề thi (public/js/exam-manage.js)

   API (routes/dethi.js, gắn tại /api/dethi):
   GET    /api/dethi             -> { success, exams: [{ id, versionCode, status, generatedAt,
                                       approvedAt, matrixId, matrixName, durationMinutes,
                                       courseId, courseCode, courseName, creatorName,
                                       questionCount, levels: { DE, TRUNG_BINH, KHO } }] }
   GET    /api/dethi/:id         -> { success, exam: { ...như trên, questions: [{ order, code,
                                       content, type, difficulty, options, answer, optionOrder,
                                       chapterName, outcomeCode }] } }
   PUT    /api/dethi/:id/status  body: { action: archive | restore }
   Đề được DUYỆT và CỐ ĐỊNH ngay khi bấm Lưu ở trang Sinh đề: xem / in đề / in đáp án / tải ma trận.
   Đề đã duyệt: xóa được cả đợt (đề gốc + mã đề) trong 24 giờ đầu; quá hạn thì chỉ lưu trữ.
   DELETE /api/dethi/:id
   ===================================================================== */
(() => {
    "use strict";

    const API = {
        list: "/api/dethi",
        item: (id) => `/api/dethi/${encodeURIComponent(id)}`,
        status: (id) => `/api/dethi/${encodeURIComponent(id)}/status`,
    };

    const LEVELS = [
        { key: "DE", label: "Dễ" },
        { key: "TRUNG_BINH", label: "Trung bình" },
        { key: "KHO", label: "Khó" },
    ];
    const LEVEL_LABEL = Object.fromEntries(LEVELS.map((l) => [l.key, l.label]));
    const STATUS = {
        NHAP: { label: "Bản nháp", cls: "st-draft" },
        DA_SINH: { label: "Chưa duyệt", cls: "st-ready" },
        DA_DUYET: { label: "Đã duyệt", cls: "st-approved" },
        DA_LUU_TRU: { label: "Đã lưu trữ", cls: "st-archived" },
    };

    const state = {
        exams: [],
        detail: null, // đề đang mở trong hộp thoại
        showAnswers: true,
        pending: null, // { id, action } đang chờ xác nhận
    };

    const $ = (id) => document.getElementById(id);
    const el = {};
    const ESC = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
    };
    const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
    // Đề gốc của mỗi lần duyệt: mã 101, 201… (đuôi 01); dữ liệu cũ: GOC_01, GOC_02…
    const isBaseCode = (code) => /^GOC_/i.test(String(code || "")) || /^\d+01$/.test(String(code || ""));
    const letter = (i) => String.fromCharCode(65 + i);
    const fmtDate = (v) => (v ? new Date(v).toLocaleString("vi-VN") : "–");

    /* ---------------- Gọi API ---------------- */
    async function request(url, options = {}) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        let res;
        try {
            res = await fetch(url, {
                headers: {
                    "Content-Type": "application/json",
                    Accept: "application/json",
                },
                credentials: "same-origin",
                signal: controller.signal,
                ...options,
            });
        } catch (err) {
            throw new Error(
                err.name === "AbortError"
                    ? "Máy chủ không phản hồi."
                    : "Không kết nối được máy chủ.",
            );
        } finally {
            clearTimeout(timer);
        }
        const type = res.headers.get("content-type") || "";
        const body = type.includes("application/json")
            ? await res.json()
            : null;
        if (!res.ok) {
            throw new Error(
                (body && (body.message || body.error)) ||
                    (res.status === 404
                        ? "Máy chủ không có địa chỉ này (404): route chưa được gắn hoặc chưa khởi động lại server"
                        : `Máy chủ trả về mã lỗi ${res.status}`),
            );
        }
        if (!body) {
            throw new Error(
                "Máy chủ trả về trang HTML thay vì dữ liệu: route chưa được gắn hoặc chưa khởi động lại server",
            );
        }
        return body;
    }

    /* ---------------- Thông báo ---------------- */
    let messageTimer = null;
    function showMessage(text, type = "success") {
        el.pageMessage.className = `alert alert-${type}`;
        el.pageMessage.textContent = text;
        clearTimeout(messageTimer);
        messageTimer = setTimeout(
            () => el.pageMessage.classList.add("d-none"),
            6000,
        );
    }

    /* ---------------- Danh sách ---------------- */
    function renderStats() {
        const count = (s) => state.exams.filter((e) => e.status === s).length;
        el.statTotal.textContent = state.exams.length;
        el.statPending.textContent = count("DA_DUYET");
        el.statApproved.textContent = new Set(state.exams.map((e) => e.matrixId)).size;
        el.statArchived.textContent = count("DA_LUU_TRU");
    }

    function fillFilters() {
        const keepCourse = el.courseFilter.value;
        const courses = new Map();
        state.exams.forEach((e) => {
            courses.set(
                String(e.courseId),
                `${e.courseCode} – ${e.courseName}`,
            );
        });
        const opts = (map) =>
            [...map]
                .sort((a, b) => a[1].localeCompare(b[1], "vi"))
                .map(
                    ([id, name]) =>
                        `<option value="${esc(id)}">${esc(name)}</option>`,
                )
                .join("");
        el.courseFilter.innerHTML = `<option value="">Tất cả học phần</option>${opts(courses)}`;
        if (courses.has(keepCourse)) el.courseFilter.value = keepCourse;
        // Lọc theo ma trận đề của khoa đã dùng để sinh đề
        const keepMatrix = el.matrixFilter.value;
        const matrices = new Map();
        state.exams.forEach((e) => matrices.set(String(e.matrixId), `${e.courseCode} · ${e.matrixName}`));
        el.matrixFilter.innerHTML = `<option value="">Tất cả ma trận</option>${opts(matrices)}`;
        if (matrices.has(keepMatrix)) el.matrixFilter.value = keepMatrix;
    }

    /* Dòng phụ dưới tên đề: tên ma trận + thời gian; tên ma trận đã có "… phút" thì không ghi lại */
    function subLine(e) {
        const parts = [];
        if (e.examName) parts.push(e.matrixName);
        const name = e.examName ? e.matrixName : "";
        if (!/\d+\s*phút/i.test(String(name || "")) && e.durationMinutes) parts.push(`${e.durationMinutes} phút`);
        return parts.join(" · ");
    }

    /* Loại kỳ thi: ma trận của khoa = cuối kỳ, ma trận giảng viên tự lập = giữa kỳ */
    const kindTag = (e) =>
        e.examKind === "GIUA_KY"
            ? '<span class="dt-kind is-mid">Giữa kỳ</span>'
            : '<span class="dt-kind">Kết thúc HP</span>';

    function actionButtons(e) {
        const btn = (action, icon, title, extra = "") =>
            `<button type="button" class="dt-icon-btn ${extra}" data-action="${action}" data-id="${esc(e.id)}" title="${title}" aria-label="${title} đề ${esc(e.versionCode)}"><i class="bi ${icon}"></i></button>`;
        const out = [btn("view", "bi-eye", "Xem đề")];
        // Không còn nút lưu trữ; đề đã lưu trữ từ trước vẫn khôi phục được
        if (e.status === "DA_LUU_TRU")
            out.push(btn("restore", "bi-box-arrow-up", "Khôi phục"));
        // Đề đã duyệt: chỉ xóa được cả đợt trong 24 giờ đầu (lỡ duyệt nhầm)
        if (e.canDeleteBatch)
            out.push(btn("deleteBatch", "bi-trash", "Xóa cả đợt", "is-danger"));
        else if (e.status !== "DA_DUYET" && e.status !== "DA_LUU_TRU")
            out.push(btn("delete", "bi-trash", "Xóa", "is-danger"));
        return out.join("");
    }

    function renderList() {
        const kw = el.keyword.value.trim().toLowerCase();
        const courseId = el.courseFilter.value;
        const matrixId = el.matrixFilter.value;
        const status = el.statusFilter.value;

        const rows = state.exams.filter((e) => {
            if (courseId && String(e.courseId) !== courseId) return false;
            if (matrixId && String(e.matrixId) !== matrixId) return false;
            if (status && e.status !== status) return false;
            if (!kw) return true;
            return [
                e.versionCode,
                e.examName,
                e.matrixName,
                e.courseCode,
                e.courseName,
            ].some((t) =>
                String(t ?? "")
                    .toLowerCase()
                    .includes(kw),
            );
        });

        el.resultCount.textContent = `${rows.length} đề`;
        el.tableSummary.textContent = rows.length
            ? `Hiển thị ${rows.length} / ${state.exams.length} đề`
            : "Không có đề phù hợp";

        if (!rows.length) {
            el.tableBody.innerHTML = `<tr><td colspan="7" class="table-placeholder">${
                state.exams.length
                    ? "Không tìm thấy đề phù hợp với bộ lọc."
                    : "Chưa có đề nào. Vào trang Sinh đề thi để tạo đề từ ma trận."
            }</td></tr>`;
            return;
        }

        // Gom các đề cùng một lần duyệt thành nhóm liền nhau (lần mới trước),
        // trong nhóm xếp theo mã đề tăng dần: 201 (đề gốc), 202, 203…
        const order = [];
        const groups = new Map();
        rows.forEach((e) => {
            const key = e.batchKey || `id-${e.id}`;
            if (!groups.has(key)) {
                groups.set(key, []);
                order.push(key);
            }
            groups.get(key).push(e);
        });
        const sorted = order.flatMap((key) =>
            groups.get(key).sort((a, b) =>
                String(a.versionCode).localeCompare(String(b.versionCode), "vi", { numeric: true }),
            ),
        );

        el.tableBody.innerHTML = sorted
            .map((e, i) => {
                const st = STATUS[e.status] || {
                    label: e.status,
                    cls: "st-draft",
                };
                const chips = LEVELS.map(
                    (l) =>
                        `<span class="dt-chip lv-${l.key}">${l.label} ${e.levels?.[l.key] ?? 0}</span>`,
                ).join("");
                const newBatch = i > 0 && (sorted[i - 1].batchKey || "") !== (e.batchKey || "");
                return `<tr class="${newBatch ? "dt-batch-start" : ""}">
                    <td><span class="dt-code">Mã đề ${esc(e.versionCode)}</span>${isBaseCode(e.versionCode) ? '<span class="dt-sub">Đề gốc</span>' : ""}</td>
                    <td><span class="dt-name">${esc(e.examName || e.matrixName)}</span>${kindTag(e)}<span class="dt-sub">${esc(subLine(e))}</span></td>
                    <td><span class="dt-code alt">${esc(e.courseCode)}</span><span class="dt-sub">${esc(e.courseName)}</span></td>
                    <td><strong>${esc(e.questionCount)}</strong> câu<span class="dt-dist">${chips}</span></td>
                    <td>${esc(fmtDate(e.generatedAt))}${e.creatorName ? `<span class="dt-sub">${esc(e.creatorName)}</span>` : ""}</td>
                    <td><span class="dt-badge ${st.cls}">${esc(st.label)}</span>${e.approvedAt ? `<span class="dt-sub">${esc(fmtDate(e.approvedAt))}</span>` : ""}</td>
                    <td class="text-end text-nowrap">${actionButtons(e)}</td>
                </tr>`;
            })
            .join("");
    }

    async function refresh() {
        try {
            const r = await request(API.list);
            state.exams = Array.isArray(r.exams) ? r.exams : [];
            el.apiBanner.classList.add("d-none");
        } catch (err) {
            console.warn("[dethi] Không gọi được API:", err.message);
            state.exams = [];
            el.apiReason.textContent = `Lý do: ${err.message}. Địa chỉ đã gọi: ${API.list}`;
            el.apiBanner.classList.remove("d-none");
        }
        fillFilters();
        renderStats();
        renderList();
    }

    /* ---------------- Hiển thị câu hỏi ---------------- */
    function orderedKeys(q, keys) {
        const order = Array.isArray(q.optionOrder)
            ? q.optionOrder.map(String)
            : [];
        return order.length === keys.length &&
            order.every((k) => keys.includes(k))
            ? order
            : keys;
    }
    const objOf = (v) => (v && typeof v === "object" ? v : {});

    /* Đáp án dạng chữ ngắn, theo đúng thứ tự phương án của đề (dùng cho bảng đáp án) */
    function answerText(q) {
        const options = objOf(q.options);
        const answer = objOf(q.answer);
        if (q.type === "DUNG_SAI") {
            return orderedKeys(q, Object.keys(options))
                .map(
                    (k, i) =>
                        `${letter(i).toLowerCase()}) ${answer[k] === true ? "Đúng" : "Sai"}`,
                )
                .join("; ");
        }
        if (q.type === "GHEP_HOP") {
            const right = orderedKeys(q, Object.keys(objOf(options.cot_phai)));
            return Object.keys(objOf(options.cot_trai))
                .map((k, i) => {
                    const pos = right.indexOf(String(answer[k]));
                    return `${i + 1} – ${pos >= 0 ? letter(pos).toLowerCase() : "?"}`;
                })
                .join("; ");
        }
        if (q.type === "DIEN_KHUYET") {
            const list = Array.isArray(answer.dap_an)
                ? answer.dap_an
                : answer.dap_an != null
                  ? [answer.dap_an]
                  : [];
            return list.join("; ");
        }
        const keys = orderedKeys(q, Object.keys(options));
        const correct = Array.isArray(answer.dap_an)
            ? answer.dap_an.map(String)
            : [String(answer.dap_an)];
        return keys
            .map((k, i) => (correct.includes(k) ? letter(i) : ""))
            .filter(Boolean)
            .join(", ");
    }

    /* Phần phương án của một câu. show = có đánh dấu đáp án hay không */
    function renderOptions(q, show) {
        const options = objOf(q.options);
        const answer = objOf(q.answer);

        if (q.type === "DUNG_SAI") {
            const keys = orderedKeys(q, Object.keys(options));
            if (!keys.length) return "";
            return `<ul class="dt-opts">${keys
                .map(
                    (k, i) =>
                        `<li><b>${letter(i).toLowerCase()})</b> ${esc(options[k])}${
                            show
                                ? ` <span class="dt-tf ${answer[k] === true ? "is-true" : "is-false"}">${answer[k] === true ? "Đúng" : "Sai"}</span>`
                                : ""
                        }</li>`,
                )
                .join("")}</ul>`;
        }
        if (q.type === "GHEP_HOP") {
            const left = objOf(options.cot_trai);
            const right = objOf(options.cot_phai);
            const leftKeys = Object.keys(left);
            const rightKeys = orderedKeys(q, Object.keys(right));
            if (!leftKeys.length) return "";
            return `<div class="dt-match">
                    <ul class="dt-opts">${leftKeys.map((k, i) => `<li><b>${i + 1}.</b> ${esc(left[k])}</li>`).join("")}</ul>
                    <ul class="dt-opts">${rightKeys.map((k, i) => `<li><b>${letter(i).toLowerCase()})</b> ${esc(right[k])}</li>`).join("")}</ul>
                </div>${show ? `<div class="dt-key">Đáp án: ${esc(answerText(q))}</div>` : ""}`;
        }
        if (q.type === "DIEN_KHUYET") {
            const text = answerText(q);
            return show && text
                ? `<div class="dt-key">Đáp án: ${esc(text)}</div>`
                : "";
        }
        const keys = orderedKeys(q, Object.keys(options));
        if (!keys.length) return "";
        const correct = Array.isArray(answer.dap_an)
            ? answer.dap_an.map(String)
            : [String(answer.dap_an)];
        return `<ul class="dt-opts">${keys
            .map((k, i) => {
                const ok = show && correct.includes(k);
                return `<li class="${ok ? "is-correct" : ""}"><b>${letter(i)}.</b> ${esc(options[k])}${ok ? ' <i class="bi bi-check-circle-fill" aria-label="Đáp án đúng"></i>' : ""}</li>`;
            })
            .join("")}</ul>`;
    }

    /* ---------------- Trang xem đề ---------------- */
    function renderDetail() {
        const e = state.detail;
        if (!e) return;
        const st = STATUS[e.status] || { label: e.status, cls: "st-draft" };
        const qs = e.questions || [];
        el.detailTitle.textContent = `${e.examName ? `${e.examName} – ` : ""}Mã đề ${e.versionCode}${isBaseCode(e.versionCode) ? " (đề gốc)" : ""}`;
        el.detailSub.textContent = `${e.courseCode} – ${e.courseName} · ${e.examKind === "GIUA_KY" ? "Thi giữa kỳ" : "Thi kết thúc học phần"} · ${e.matrixName}`;
        // Bố cục rộng hết trang: cột trái là nội dung đề, cột phải là thông tin + điều hướng nhanh
        const total = qs.length || 1;
        const levelBar = ["DE", "TRUNG_BINH", "KHO"]
            .map((k) => (e.levels[k] ? `<span class="lv-${k}" style="flex:${e.levels[k]}" title="${esc(LEVEL_LABEL[k])}: ${e.levels[k]}"></span>` : ""))
            .join("");
        const groups = new Map();
        qs.forEach((q, i) => {
            const key = q.chapterName || "Khác";
            if (!groups.has(key)) groups.set(key, { name: key, DE: 0, TRUNG_BINH: 0, KHO: 0, first: i + 1 });
            const g = groups.get(key);
            if (g[q.difficulty] !== undefined) g[q.difficulty]++;
        });
        const siblings = (e.siblings || []).filter((x) => x.id);
        el.detailBody.innerHTML = `
            <div class="dt-read">
                <div class="dt-read-main">
                    ${
                        qs.length
                            ? `<ol class="dt-qlist">${qs
                                  .map(
                                      (q, i) => `<li class="dt-q" id="dtq-${i + 1}">
                                        <div class="dt-q-head">
                                            <span class="dt-q-no">Câu ${i + 1}</span>
                                            <span class="dt-code">${esc(q.code)}</span>
                                            <span class="dt-chip lv-${esc(q.difficulty)}">${esc(LEVEL_LABEL[q.difficulty] || q.difficulty)}</span>
                                            <span class="dt-q-meta">${esc(q.chapterName)}${q.outcomeCode ? ` · ${esc(q.outcomeCode)}` : ""}</span>
                                        </div>
                                        <div class="dt-q-text">${esc(q.content)}</div>
                                        ${renderOptions(q, state.showAnswers)}
                                    </li>`,
                                  )
                                  .join("")}</ol>`
                            : '<div class="dt-empty"><i class="bi bi-file-earmark"></i>Đề này chưa có câu hỏi nào.</div>'
                    }
                </div>
                <aside class="dt-read-side">
                    <section class="dt-side-card">
                        <h2>Thông tin đề</h2>
                        <dl class="dt-side-facts">
                            <div><dt>Trạng thái</dt><dd><span class="dt-badge ${st.cls}">${esc(st.label)}</span></dd></div>
                            <div><dt>Số câu</dt><dd>${qs.length}</dd></div>
                            <div><dt>Thời gian</dt><dd>${esc(e.durationMinutes)} phút</dd></div>
                            <div><dt>Thời điểm sinh</dt><dd>${esc(fmtDate(e.generatedAt))}</dd></div>
                        </dl>
                        <div class="dt-levelbar" aria-hidden="true">${levelBar}</div>
                        <div class="dt-levels">
                            <span><i class="lv-DE"></i>Dễ <b>${e.levels.DE}</b></span>
                            <span><i class="lv-TRUNG_BINH"></i>TB <b>${e.levels.TRUNG_BINH}</b></span>
                            <span><i class="lv-KHO"></i>Khó <b>${e.levels.KHO}</b></span>
                        </div>
                    </section>
                    ${
                        siblings.length > 1
                            ? `<section class="dt-side-card">
                                <h2>Mã đề cùng đợt</h2>
                                <div class="dt-sibs">${siblings
                                    .map(
                                        (x) =>
                                            `<button type="button" class="${String(x.id) === String(e.id) ? "is-current" : ""}" data-open-exam="${esc(x.id)}">${esc(x.code)}${isBaseCode(x.code) ? " <small>gốc</small>" : ""}</button>`,
                                    )
                                    .join("")}</div>
                            </section>`
                            : ""
                    }
                    ${
                        qs.length
                            ? `<section class="dt-side-card">
                                <h2>Phân bố theo chương</h2>
                                <ul class="dt-chapters">${[...groups.values()]
                                    .map(
                                        (g) => `<li><a href="#dtq-${g.first}" data-jump="${g.first}">${esc(g.name)}</a>
                                            <span>${g.DE + g.TRUNG_BINH + g.KHO} câu · ${Math.round(((g.DE + g.TRUNG_BINH + g.KHO) / total) * 100)}%</span></li>`,
                                    )
                                    .join("")}</ul>
                            </section>
                            <section class="dt-side-card dt-side-jump">
                                <h2>Đi tới câu</h2>
                                <div class="dt-jump">${qs
                                    .map((q, i) => `<a href="#dtq-${i + 1}" data-jump="${i + 1}" class="lv-${esc(q.difficulty)}">${i + 1}</a>`)
                                    .join("")}</div>
                            </section>`
                            : ""
                    }
                </aside>
            </div>`;
        // Đề lưu = đã duyệt, in được ngay; xuất từ bản chụp nội dung lúc duyệt
        const printable = qs.length > 0;
        el.matrixExportBtn.href = e.matrixId ? `/api/matrande/${encodeURIComponent(e.matrixId)}/export` : "#";
        el.matrixExportBtn.classList.toggle("disabled", !e.matrixId);
        [el.printExamBtn, el.printKeyBtn].forEach((btn) => {
            btn.disabled = !printable;
            btn.title = printable ? "" : "Đề chưa có câu hỏi nào.";
        });
    }

    function onDetailClick(event) {
        const jump = event.target.closest("[data-jump]");
        if (jump) {
            event.preventDefault();
            document.getElementById(`dtq-${jump.dataset.jump}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
            return;
        }
        const sib = event.target.closest("[data-open-exam]");
        if (sib && !sib.classList.contains("is-current")) openDetail(sib.dataset.openExam);
    }

    /* Chuyển giữa danh sách và trang xem đề; địa chỉ có ?id=… nên tải lại / gửi link / nút Back đều dùng được */
    function showList(push = true) {
        state.detail = null;
        el.detailView.hidden = true;
        el.listView.hidden = false;
        document.title = state.listTitle;
        if (push) history.pushState({}, "", "/dethi.html");
    }

    async function openDetail(id, push = true) {
        state.detail = null;
        el.detailTitle.textContent = "Chi tiết đề thi";
        el.detailSub.textContent = "";
        el.detailBody.innerHTML =
            '<div class="dt-empty"><div class="spinner-border spinner-border-sm me-2" aria-hidden="true"></div>Đang tải đề thi...</div>';
        el.printExamBtn.disabled = true;
        el.printKeyBtn.disabled = true;
        el.listView.hidden = true;
        el.detailView.hidden = false;
        window.scrollTo(0, 0);
        if (push) history.pushState({ id: String(id) }, "", `/dethi.html?id=${encodeURIComponent(id)}`);
        try {
            const r = await request(API.item(id));
            state.detail = r.exam;
            renderDetail();
            document.title = `${el.detailTitle.textContent} | QuizMatrix`;
        } catch (err) {
            el.detailBody.innerHTML = `<div class="alert alert-danger mb-0">Không tải được đề thi: ${esc(err.message)}</div>`;
        }
    }

    /* ---------------- In đề và đáp án ---------------- */
    // Đề in theo mẫu ĐGMH_BM 6 (Đề thi trắc nghiệm); chỗ chưa có dữ liệu để dấu chấm cho điền tay
    const DOTS = "………………";
    const fill = (v, dots = DOTS) => (v ? esc(v) : dots);
    function schoolYear(date) {
        const d = date ? new Date(date) : new Date();
        const y = d.getFullYear();
        return d.getMonth() >= 7 ? `${y} – ${y + 1}` : `${y - 1} – ${y}`;
    }

    // Đánh số trang ở chân trang: đề "mã đề - trang/tổng số trang" (Lưu ý 2 của mẫu), đáp án "Trang x/y"
    function setPageFooter(text) {
        let tag = document.getElementById("prPageStyle");
        if (!tag) {
            tag = document.createElement("style");
            tag.id = "prPageStyle";
            document.head.appendChild(tag);
        }
        tag.textContent = `@media print { @page { @bottom-center { content: ${text};
            font-family: "Times New Roman", Times, serif; font-size: 11pt; } } }`;
    }
    const cssStr = (v) => `"${String(v ?? "").replace(/["\\]/g, "")}"`;
    const examFooter = (code) => setPageFooter(`${cssStr(code + " - ")} counter(page) "/" counter(pages)`);

    const keyText = (q) => {
        if (q.type === "DUNG_SAI") {
            const options = objOf(q.options);
            const answer = objOf(q.answer);
            return orderedKeys(q, Object.keys(options))
                .map((k, i) => `${letter(i).toLowerCase()}) ${answer[k] === true ? "Đ" : "S"}`)
                .join("; ");
        }
        return answerText(q);
    };
    const isFinal = (e) => e.examKind !== "GIUA_KY";
    const cleanUnit = (v, prefix) => (v ? v.replace(prefix, "").toUpperCase() : "");

    /* Khung thông tin đầu trang dùng chung cho BM 6a (đề) và BM 6c (đáp án) */
    function headInfo(e, withStudent) {
        return `<table class="bm-head">
                <tr>
                    <td class="bm-left">
                        <div class="bm-center">KHOA ${fill(cleanUnit(e.facultyName, /^khoa\s+/i))}</div>
                        <div class="bm-center"><b>BỘ MÔN ${fill(cleanUnit(e.departmentName, /^bộ môn\s+/i))}</b></div>
                        <div>Nhóm/lớp: ${fill(e.classCode, "………………………………")}</div>
                        <div>Mã nhóm/lớp: ……………………………</div>
                    </td>
                    <td class="bm-right">
                        <div class="bm-center"><b>HỘI ĐỒNG THI HỌC KỲ</b></div>
                        <div>NĂM HỌC: ${schoolYear(e.approvedAt || e.generatedAt)}</div>
                        <div>Học phần: ${esc(e.courseName)}</div>
                        <div>Mã HP: ${esc(e.courseCode)} &nbsp;&nbsp; Thời gian làm bài: ${esc(e.durationMinutes)} phút</div>
                    </td>
                </tr>
                ${
                    withStudent
                        ? `<tr>
                    <td class="bm-left">
                        <div>Họ và tên sinh viên: …………………………</div>
                        <div>Mã số sinh viên: ………………………………</div>
                    </td>
                    <td class="bm-right">
                        <div>Chữ ký cán bộ coi thi 1: ………………………</div>
                        <div>Chữ ký cán bộ coi thi 2: ………………………</div>
                    </td>
                </tr>`
                        : ""
                }
            </table>`;
    }

    /* Đề thi kết thúc học phần: mẫu ĐGMH_BM 6a – làm bài trên Phiếu trả lời trắc nghiệm */
    function printFinalExam(e) {
        return `
            <div class="bm-form">ĐGMH_BM 6a</div>
            ${headInfo(e, true)}
            <div class="bm-title">
                <b>${e.printNo ? `ĐỀ THI SỐ: ${esc(e.printNo)} &nbsp; – &nbsp; ` : ""}MÃ ĐỀ: ${esc(e.versionCode)}</b>
                <div>Sinh viên ${esc(e.printDocs || "………….")} sử dụng tài liệu.</div>
            </div>
            <div class="bm-section">NỘI DUNG ĐỀ THI</div>
            ${questionList(e)}
            <div class="bm-note">Chú thích:
                <ol class="bm-notes">
                    <li>Thí sinh làm bài: <i>trên Phiếu trả lời trắc nghiệm</i></li>
                    <li>Thí sinh nộp lại đề thi (nếu có)</li>
                </ol>
            </div>
            <div class="bm-end"><div>HẾT.</div><div>(Cán bộ coi thi không giải thích gì thêm)</div></div>`;
    }

    /* Đề kiểm tra giữa kỳ: mẫu ĐGMH_BM 6 – làm bài trên đề */
    function printMidExam(e) {
        return `
            <div class="bm-form">ĐGMH_BM 6</div>
            <table class="bm-head">
                <tr>
                    <td class="bm-left">
                        <div class="bm-center">KHOA ${fill(cleanUnit(e.facultyName, /^khoa\s+/i))}</div>
                        <div class="bm-center"><b>BỘ MÔN: ${fill(cleanUnit(e.departmentName, /^bộ môn\s+/i))}</b></div>
                        <div>Nhóm/lớp: ${fill(e.classCode, "………………………………")}</div>
                        <div>Mã nhóm/lớp: ……………………………</div>
                    </td>
                    <td class="bm-right">
                        <div class="bm-center"><b>HỘI ĐỒNG THI HỌC KỲ</b></div>
                        <div>NĂM HỌC: ${schoolYear(e.approvedAt || e.generatedAt)}</div>
                        <div>Học phần: ${esc(e.courseName)} <i>(Mã HP: ${esc(e.courseCode)})</i></div>
                        <div>Thời gian làm bài: ${esc(e.durationMinutes)} phút</div>
                    </td>
                </tr>
                <tr>
                    <td class="bm-left">
                        <div>Họ và tên sinh viên: …………………………</div>
                        <div>Mã số sinh viên: ………………………………</div>
                    </td>
                    <td class="bm-right bm-small">
                        <div>Chữ ký cán bộ coi thi 1: ………………</div>
                        <div>Chữ ký cán bộ coi thi 2: ………………</div>
                        <div>Số phách: ……………… &nbsp; (do thư ký ghi)</div>
                    </td>
                </tr>
            </table>
            <table class="bm-head bm-score">
                <tr>
                    <td class="bm-left">Chữ ký cán bộ chấm thi: ………………</td>
                    <td class="bm-right">Số phách: ………………</td>
                </tr>
                <tr>
                    <td class="bm-left bm-center bm-mid" rowspan="2">Điểm thi:</td>
                    <td class="bm-right">Bằng số: ………………………………</td>
                </tr>
                <tr><td class="bm-right">Bằng chữ: ………………………………</td></tr>
            </table>
            <div class="bm-title">
                <b>${e.printNo ? `ĐỀ THI SỐ: ${esc(e.printNo)} &nbsp; – &nbsp; ` : ""}MÃ ĐỀ: ${esc(e.versionCode)}</b>
                <div>Sinh viên ${esc(e.printDocs || "………….")} sử dụng tài liệu.</div>
            </div>
            <div class="bm-section">NỘI DUNG ĐỀ THI</div>
            ${questionList(e)}
            <div class="bm-note">Chú thích: Thí sinh làm bài: <i>trên đề thi</i></div>
            <div class="bm-end"><div>HẾT.</div><div>(Cán bộ coi thi không giải thích gì thêm)</div></div>`;
    }

    // Phương án ngắn thì xếp 4 hoặc 2 cột cho đề gọn, đỡ tốn giấy
    function optionCols(q) {
        if (q.type && q.type !== "NHIEU_LUA_CHON") return "";
        const longest = Math.max(0, ...Object.values(objOf(q.options)).map((v) => String(v ?? "").length));
        return longest <= 22 ? "pr-cols-4" : longest <= 48 ? "pr-cols-2" : "";
    }
    const questionList = (e) =>
        `<ol class="pr-list">${e.questions
            .map(
                (q, i) =>
                    `<li class="${optionCols(q)}"><div class="pr-q"><b>Câu ${i + 1}.</b> ${esc(q.content)}</div>${renderOptions(q, false)}</li>`,
            )
            .join("")}</ol>`;

    /* Trước khi in đề: giảng viên tự nhập "Đề thi số" và chọn có được sử dụng tài liệu không;
       lựa chọn được nhớ theo đợt để in các mã đề cùng đợt ra giống nhau. */
    const printPrefKey = (e) => `qm-print-${e.batchKey || e.id}`;
    function readPref(e) {
        try {
            return JSON.parse(localStorage.getItem(printPrefKey(e)) || "null");
        } catch {
            return null;
        }
    }
    function askPrintOptions(e) {
        const saved = readPref(e) || {};
        const no = saved.no || ""; // người dùng tự nhập; để trống thì chỉ in "MÃ ĐỀ"
        const docs = saved.docs || "không được";
        return new Promise((resolve) => {
            const box = document.createElement("div");
            box.className = "qm-dlg";
            box.setAttribute("role", "dialog");
            box.setAttribute("aria-modal", "true");
            box.setAttribute("aria-labelledby", "prOptTitle");
            box.innerHTML = `<form class="qm-dlg-card pr-opt">
                    <span class="qm-dlg-icon"><i class="bi bi-printer"></i></span>
                    <h6 id="prOptTitle">In đề – Mã đề ${esc(e.versionCode)}</h6>
                    <label class="pr-opt-row">Đề thi số
                        <input type="number" name="no" min="1" max="99" value="${esc(no)}" />
                    </label>
                    <fieldset class="pr-opt-row">
                        <legend>Sinh viên sử dụng tài liệu</legend>
                        <label><input type="radio" name="docs" value="không được" ${docs === "không được" ? "checked" : ""} /> Không được</label>
                        <label><input type="radio" name="docs" value="được" ${docs === "được" ? "checked" : ""} /> Được</label>
                    </fieldset>
                    <div class="qm-dlg-actions">
                        <button type="button" data-key="cancel">Huỷ</button>
                        <button type="submit" class="qm-ok"><i class="bi bi-printer"></i> In đề</button>
                    </div>
                </form>`;
            const done = (val) => {
                document.removeEventListener("keydown", onKey, true);
                box.remove();
                resolve(val);
            };
            const onKey = (ev) => {
                if (ev.key === "Escape") {
                    ev.preventDefault();
                    done(null);
                }
            };
            box.addEventListener("click", (ev) => {
                if (ev.target === box || ev.target.closest("[data-key=cancel]")) done(null);
            });
            box.querySelector("form").addEventListener("submit", (ev) => {
                ev.preventDefault();
                const f = ev.target;
                const val = {
                    no: f.no.value.trim() ? Math.min(99, Math.max(1, Math.round(Number(f.no.value) || 1))) : "",
                    docs: f.docs.value || "không được",
                };
                try {
                    localStorage.setItem(printPrefKey(e), JSON.stringify(val));
                } catch {
                    /* trình duyệt chặn lưu: vẫn in bình thường */
                }
                done(val);
            });
            document.addEventListener("keydown", onKey, true);
            document.body.appendChild(box);
            box.querySelector("input[name=no]").focus();
        });
    }

    async function printExam() {
        const e = state.detail;
        if (!e || !e.questions || !e.questions.length) return;
        const opt = await askPrintOptions(e);
        if (!opt) return;
        examFooter(e.versionCode);
        el.printArea.innerHTML = isFinal(e)
            ? printFinalExam({ ...e, printNo: opt.no, printDocs: opt.docs })
            : printMidExam({ ...e, printNo: opt.no, printDocs: opt.docs });
        window.print();
    }

    /* Đáp án thi kết thúc học phần: mẫu ĐGMH_BM 6c – lưới 20 câu/khối, tô ô đáp án đúng */
    function correctLetters(q) {
        const options = objOf(q.options);
        const answer = objOf(q.answer);
        const keys = orderedKeys(q, Object.keys(options));
        const right = (Array.isArray(answer.dap_an) ? answer.dap_an : [answer.dap_an]).map(String);
        return new Set(keys.map((k, i) => (right.includes(k) ? letter(i) : null)).filter(Boolean));
    }
    function pointText(n) {
        const p = 10 / n;
        // Chỉ ghi số điểm khi chia hết gọn (tối đa 2 chữ số thập phân), còn lại để giảng viên điền
        return Math.abs(Math.round(p * 100) - p * 100) < 1e-9 ? p.toLocaleString("vi-VN") : "……";
    }
    function printFinalKey(e) {
        const qs = e.questions;
        const letters = ["A", "B", "C", "D"];
        const blocks = [];
        for (let start = 0; start < qs.length; start += 20) {
            const nums = Array.from({ length: 20 }, (_, j) => start + j);
            blocks.push(`<table class="bm-grid">
                <tr><th></th>${nums.map((i) => `<th>${i < qs.length ? i + 1 : ""}</th>`).join("")}</tr>
                ${letters
                    .map(
                        (L) => `<tr><th>${L}</th>${nums
                            .map((i) => (i < qs.length && correctLetters(qs[i]).has(L) ? '<td class="is-key"></td>' : "<td></td>"))
                            .join("")}</tr>`,
                    )
                    .join("")}
            </table>`);
        }
        return `
            <div class="bm-form">ĐGMH_BM 6c</div>
            ${headInfo(e, false)}
            <div class="bm-title"><b>ĐÁP ÁN</b></div>
            <div>Ghi chú: mỗi câu trả lời đúng được ${pointText(qs.length)} điểm.</div>
            <div class="bm-code"><b>Mã đề: ${esc(e.versionCode)}</b></div>
            ${blocks.join("")}
            <div class="bm-keyfoot"><i>Đáp án môn: ${esc(e.courseName)}</i></div>`;
    }

    /* Đáp án kiểm tra giữa kỳ: bảng 2 cột Câu – Đáp án */
    function printMidKey(e) {
        return `
            <div class="pr-head">
                <div class="pr-title">ĐÁP ÁN</div>
                <div class="pr-course">Học phần: ${esc(e.courseName)} (Mã HP: ${esc(e.courseCode)})</div>
                <div class="pr-meta">
                    <span>Mã đề: <b>${esc(e.versionCode)}</b></span>
                    <span>Số câu: ${e.questions.length}</span>
                    <span>Thời gian làm bài: ${esc(e.durationMinutes)} phút</span>
                </div>
            </div>
            <table class="pr-key pr-key2">
                <thead><tr><th>Câu</th><th>Đáp án</th></tr></thead>
                <tbody>${e.questions.map((q, i) => `<tr><td>${i + 1}</td><td>${esc(keyText(q)) || "–"}</td></tr>`).join("")}</tbody>
            </table>`;
    }

    function printKey() {
        const e = state.detail;
        if (!e || !e.questions || !e.questions.length) return;
        setPageFooter(`"Trang " counter(page) "/" counter(pages)`);
        el.printArea.innerHTML = isFinal(e) ? printFinalKey(e) : printMidKey(e);
        window.print();
    }

    /* ---------------- Đổi trạng thái, xóa ---------------- */
    const CONFIRM = {
        archive: {
            title: "Lưu trữ đề thi",
            ok: "Lưu trữ",
            cls: "btn-secondary",
            text: (e) =>
                `Lưu trữ đề ${e.versionCode}?`,
        },
        restore: {
            title: "Khôi phục đề thi",
            ok: "Khôi phục",
            cls: "btn-primary",
            text: (e) => `Khôi phục đề ${e.versionCode} khỏi lưu trữ?`,
        },
        delete: {
            title: "Xóa đề thi",
            ok: "Xóa đề",
            cls: "btn-danger",
            text: (e) =>
                `Xóa đề ${e.versionCode}? Không hoàn tác được.`,
        },
    };

    CONFIRM.deleteBatch = {
        title: "Xóa cả đợt đề",
        ok: "Xóa cả đợt",
        cls: "btn-danger",
        text: (e) => {
            return `Xóa cả ${e.batchSize || 1} đề của "${e.examName || e.matrixName}"? Không hoàn tác được.`;
        },
    };

    function askConfirm(id, action) {
        const exam =
            state.exams.find((e) => String(e.id) === String(id)) ||
            (state.detail && String(state.detail.id) === String(id)
                ? state.detail
                : null);
        const cfg = CONFIRM[action];
        if (!exam || !cfg) return;
        state.pending = { id, action };
        // Hộp thoại chung (cùng kiểu mọi trang)
        const ask = window.QMDialog
            ? QMDialog.confirm(cfg.text(exam), { ok: cfg.ok, danger: cfg.cls === "btn-danger" })
            : Promise.resolve(window.confirm(cfg.text(exam)));
        ask.then((ok) => {
            if (ok) runPending();
            else state.pending = null;
        });
    }

    async function runPending() {
        const p = state.pending;
        if (!p) return;
        el.confirmOkBtn.disabled = true;
        try {
            const r =
                p.action === "deleteBatch"
                    ? await request(`${API.item(p.id)}/batch`, { method: "DELETE" })
                    : p.action === "delete"
                    ? await request(API.item(p.id), { method: "DELETE" })
                    : await request(API.status(p.id), {
                          method: "PUT",
                          body: JSON.stringify({ action: p.action }),
                      });
            el.confirmModal.hide();
            // Hộp thoại chi tiết đang mở đúng đề này: cập nhật hoặc đóng lại
            if (state.detail && String(state.detail.id) === String(p.id)) {
                if (p.action === "delete" || p.action === "deleteBatch") showList();
                else if (r.exam) {
                    state.detail = {
                        ...state.detail,
                        ...r.exam,
                        questions: state.detail.questions,
                    };
                    renderDetail();
                }
            }
            await refresh();
            showMessage(r.message || "Đã cập nhật đề thi.");
        } catch (err) {
            el.confirmModal.hide();
            showMessage(err.message, "danger");
        } finally {
            el.confirmOkBtn.disabled = false;
            state.pending = null;
        }
    }

    /* ---------------- Sự kiện ---------------- */
    function bindEvents() {
        el.refreshBtn.addEventListener("click", refresh);
        el.keyword.addEventListener("input", renderList);
        [el.courseFilter, el.matrixFilter, el.statusFilter].forEach((s) =>
            s.addEventListener("change", renderList),
        );
        el.tableBody.addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-action]");
            if (!btn) return;
            const { action, id } = btn.dataset;
            if (action === "view") openDetail(id);
            else askConfirm(id, action);
        });
        el.confirmOkBtn.addEventListener("click", runPending);
        el.showAnswers.addEventListener("change", () => {
            state.showAnswers = el.showAnswers.checked;
            renderDetail();
        });
        el.detailBody.addEventListener("click", onDetailClick);
        el.printExamBtn.addEventListener("click", printExam);
        el.printKeyBtn.addEventListener("click", printKey);
        el.backBtn.addEventListener("click", (ev) => {
            ev.preventDefault();
            showList();
        });
        window.addEventListener("popstate", () => {
            const id = new URLSearchParams(window.location.search).get("id");
            if (id) openDetail(id, false);
            else showList(false);
        });
    }

    /* ---------------- Khởi động ---------------- */
    async function init() {
        Object.assign(el, {
            pageMessage: $("pageMessage"),
            apiBanner: $("apiBanner"),
            apiReason: $("apiReason"),
            statTotal: $("statTotal"),
            statPending: $("statPending"),
            statApproved: $("statApproved"),
            statArchived: $("statArchived"),
            keyword: $("examKeyword"),
            courseFilter: $("examCourseFilter"),
            matrixFilter: $("examMatrixFilter"),
            statusFilter: $("examStatusFilter"),
            tableBody: $("examTableBody"),
            resultCount: $("examResultCount"),
            tableSummary: $("examTableSummary"),
            refreshBtn: $("refreshExams"),
            listView: $("listView"),
            detailView: $("detailView"),
            backBtn: $("backToList"),
            detailTitle: $("detailTitle"),
            detailSub: $("detailSub"),
            detailBody: $("detailBody"),
            showAnswers: $("showAnswers"),
            printExamBtn: $("printExamBtn"),
            printKeyBtn: $("printKeyBtn"),
            matrixExportBtn: $("matrixExportBtn"),
            confirmTitle: $("confirmTitle"),
            confirmBody: $("confirmBody"),
            confirmOkBtn: $("confirmOkBtn"),
            printArea: $("printArea"),
        });
        const missing = Object.keys(el).filter((k) => !el[k]);
        if (missing.length) {
            const text = `File HTML và file JS của trang Quản lý đề thi không cùng phiên bản (thiếu: ${missing.join(", ")}). Hãy thay cả hai bằng bản mới nhất rồi bấm Ctrl+F5.`;
            console.error("[dethi]", text);
            if (el.pageMessage) {
                el.pageMessage.className = "alert alert-danger";
                el.pageMessage.textContent = text;
            }
            return;
        }
        if (!window.bootstrap) {
            el.pageMessage.className = "alert alert-danger";
            el.pageMessage.textContent =
                "Chưa nạp được Bootstrap JS nên trang không hoạt động. Kiểm tra kết nối mạng tới cdn.jsdelivr.net.";
            return;
        }
        el.confirmModal = new bootstrap.Modal($("confirmModal"));

        state.listTitle = document.title;
        bindEvents();
        await refresh();

        // Mở thẳng một đề khi địa chỉ có ?id=...
        const wanted = new URLSearchParams(window.location.search).get("id");
        if (wanted) openDetail(wanted, false);
    }

    function start() {
        init().catch((err) => {
            console.error("[dethi] Lỗi khởi động:", err);
            const box = $("pageMessage");
            if (box) {
                box.className = "alert alert-danger";
                box.textContent = `Trang gặp lỗi khi khởi động: ${err.message}. Mở Console (F12) để xem chi tiết.`;
            }
        });
    }

    if (document.readyState === "loading")
        document.addEventListener("DOMContentLoaded", start);
    else start();
})();
