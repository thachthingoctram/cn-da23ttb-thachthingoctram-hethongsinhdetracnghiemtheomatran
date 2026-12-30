/* =====================================================================
   sinhde.js — Trang Sinh đề thi (bố cục gọn, không có bước duyệt)

   Hai nhánh:
   - Thi kết thúc học phần: quản trị viên import ma trận đề (mẫu Word BM04 của khoa) cho học phần,
     mọi giảng viên dạy học phần dùng chung ma trận đó để sinh đề.
   - Thi giữa kỳ: giảng viên chọn học phần, tích chương và tự nhập số câu Dễ / TB / Khó của từng chương.
     Ma trận giữa kỳ được lưu lại và chỉ người lập thấy.
   1. Chọn ma trận đề của khoa (chỉ sinh được khi ngân hàng đủ câu cho mọi ô)
   2. Chọn số mã đề → Sinh đề (chỉ là bản xem trước)
   3. Kiểm tra, đổi câu nếu cần → Lưu. Đề lưu xong xem / in được ngay ở trang Đề đã sinh.

   API (routes/sinhde.js):
   GET  /api/sinhde/matrices   POST /api/sinhde/generate
   POST /api/sinhde/swap       POST /api/sinhde/save -> { exams: [{ id, versionCode }] }
   ===================================================================== */
(() => {
    "use strict";

    const API = {
        matrices: "/api/sinhde/matrices",
        generate: "/api/sinhde/generate",
        swap: "/api/sinhde/swap",
        save: "/api/sinhde/save",
        reuse: "/api/sinhde/reuse",
        courses: "/api/sinhde/courses",
        midChapters: "/api/sinhde/midterm/chapters",
        midterm: "/api/sinhde/midterm",
    };
    const KIND_TEXT = {
        CUOI_KY: { group: "CĐR", matrix: "Ma trận đề thi của khoa", hint: "VD: Thi kết thúc học phần – Học kỳ 1" },
        GIUA_KY: { group: "Chương", matrix: "Ma trận giữa kỳ của bạn", hint: "VD: Thi giữa kỳ – Học kỳ 1" },
    };

    const LEVELS = [
        { key: "DE", label: "Dễ" },
        { key: "TRUNG_BINH", label: "Trung bình" },
        { key: "KHO", label: "Khó" },
    ];
    const LEVEL_LABEL = Object.fromEntries(LEVELS.map((l) => [l.key, l.label]));
    const MAX_EXAMS = 50;

    const state = {
        kind: "CUOI_KY", // CUOI_KY: ma trận của khoa · GIUA_KY: ma trận giảng viên tự lập
        courses: [], // học phần được phân công (nhánh giữa kỳ)
        midCourseId: "",
        midChapters: [], // chương của học phần đang lập ma trận giữa kỳ
        editing: null, // ma trận giữa kỳ đang sửa (null = lập mới)
        matrices: [],
        reuse: null, // thống kê câu của đề gốc trùng với các đề đã duyệt trước
        matrix: null, // ma trận đang chọn
        exams: [], // bản xem trước, chưa lưu: [{ questions }]
        active: 0, // mã đề đang xem
        showAnswers: true,
        busy: false,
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
    const letter = (i) => String.fromCharCode(65 + i);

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
            const err = new Error(
                (body && (body.message || body.error)) ||
                    (res.status === 404
                        ? "Máy chủ không có địa chỉ này (404): route chưa được gắn hoặc chưa khởi động lại server"
                        : `Máy chủ trả về mã lỗi ${res.status}`),
            );
            err.status = res.status;
            err.details = body && Array.isArray(body.errors) ? body.errors : [];
            throw err;
        }
        if (!body) {
            throw new Error(
                "Máy chủ trả về trang HTML thay vì dữ liệu: route chưa được gắn hoặc chưa khởi động lại server",
            );
        }
        return body;
    }
    const post = (url, data) =>
        request(url, { method: "POST", body: JSON.stringify(data) });

    /* ---------------- Thông báo ---------------- */
    let messageTimer = null;
    function showMessage(text, type = "success", details = []) {
        el.pageMessage.className = `alert alert-${type}`;
        el.pageMessage.innerHTML =
            esc(text) +
            (details.length
                ? `<ul class="mb-0 mt-2">${details.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>`
                : "");
        clearTimeout(messageTimer);
        if (type === "success") {
            messageTimer = setTimeout(
                () => el.pageMessage.classList.add("d-none"),
                6000,
            );
        }
        el.pageMessage.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    const hideMessage = () => el.pageMessage.classList.add("d-none");

    /* ---------------- 1. Ma trận ---------------- */
    // Ma trận đang áp dụng do quản trị viên import cho học phần giảng viên được phân công
    function visibleMatrices() {
        return state.matrices.filter(
            (m) =>
                (m.kind || "CUOI_KY") === state.kind &&
                (state.kind !== "GIUA_KY" || String(m.courseId) === String(state.midCourseId)),
        );
    }
    const isMid = () => state.kind === "GIUA_KY";
    const groupLabel = () => KIND_TEXT[state.kind].group;

    function pickMatrix(id) {
        const list = visibleMatrices();
        return list.find((m) => String(m.id) === String(id)) || (list.length === 1 ? list[0] : null);
    }

    function fillMatrixSelect() {
        const groups = new Map();
        const list = visibleMatrices();
        list.forEach((m) => {
            const label = `${m.courseCode} – ${m.courseName}`;
            if (!groups.has(label)) groups.set(label, []);
            groups.get(label).push(m);
        });
        el.matrixSelect.innerHTML = list.length
            ? '<option value="">— Chọn ma trận —</option>' +
              [...groups]
                  .map(
                      ([label, list]) =>
                          `<optgroup label="${esc(label)}">${list
                              .map(
                                  (m) =>
                                      `<option value="${esc(m.id)}">${esc(m.name)} · ${esc(m.totalQuestions)} câu${
                                          m.createdAt && Date.now() - new Date(m.createdAt).getTime() < 7 * 86400000 ? " · Mới" : ""
                                      }</option>`,
                              )
                              .join("")}</optgroup>`,
                  )
                  .join("")
            : `<option value="">${
                  isMid()
                      ? state.midCourseId
                          ? "Chưa có ma trận giữa kỳ – bấm Thiết lập ma trận mới"
                          : "Chọn học phần trước"
                      : "Chưa có ma trận đề của khoa"
              }</option>`;
        if (state.matrix) el.matrixSelect.value = String(state.matrix.id);
        el.matrixLabel.textContent = KIND_TEXT[state.kind].matrix;
        el.midActions.classList.toggle("d-none", !isMid());
        el.midNew.disabled = !state.midCourseId;
        el.midEdit.disabled = el.midDelete.disabled = !(isMid() && state.matrix);
    }

    function levelTotals(cells) {
        const t = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        cells.forEach((c) => {
            if (t[c.difficulty] !== undefined) t[c.difficulty] += Number(c.requiredCount);
        });
        return t;
    }

    function cellTable(m) {
        const rows = m.cells
            .map((c) => {
                const lack = c.requiredCount > c.available;
                return `<tr class="${lack ? "is-lack" : ""}">
                    <td><span class="sd-code">${esc(c.chapterCode)}</span> ${esc(c.chapterName)} <span class="sd-sub">${esc(c.outcomeCode)}</span></td>
                    <td><span class="sd-chip lv-${esc(c.difficulty)}">${esc(LEVEL_LABEL[c.difficulty] || c.difficulty)}</span></td>
                    <td class="text-center sd-num">${c.requiredCount}</td>
                    <td class="text-center sd-num">${c.available}</td>
                    <td>${
                        lack
                            ? `<span class="sd-flag is-bad"><i class="bi bi-x-circle-fill"></i> Thiếu ${c.requiredCount - c.available}</span>`
                            : '<span class="sd-flag is-ok"><i class="bi bi-check-circle-fill"></i> Đủ</span>'
                    }</td>
                </tr>`;
            })
            .join("");
        return `<div class="table-responsive sd-cells-wrap"><table class="sd-cells">
            <thead><tr><th>Chương / CĐR</th><th>Mức độ</th><th class="text-center">Cần</th><th class="text-center">Có</th><th></th></tr></thead>
            <tbody>${rows || '<tr><td colspan="5" class="text-center text-secondary py-3">Ma trận chưa có ô nào.</td></tr>'}</tbody>
        </table></div>`;
    }

    /* ---------- Loại hình câu hỏi giảng viên chọn (mặc định cả 4 loại) ---------- */
    const TYPE_KEYS = ["NHIEU_LUA_CHON", "DUNG_SAI", "GHEP_HOP", "DIEN_KHUYET"];
    function typeInputs() {
        return [...document.querySelectorAll("#typeList input[type=checkbox]")];
    }
    function selectedTypes() {
        // Thi kết thúc học phần (mẫu BM 6): chỉ trắc nghiệm nhiều lựa chọn; giữa kỳ mới chọn thêm loại khác
        if (!isMid()) return ["NHIEU_LUA_CHON"];
        return typeInputs()
            .filter((i) => i.checked && !i.disabled)
            .map((i) => i.value);
    }
    /* Số câu từng loại hình trong ngân hàng thuộc các CĐR × mức độ của ma trận */
    function updateTypeCounts(m) {
        TYPE_KEYS.forEach((t) => {
            const n = m ? m.cells.reduce((sum, c) => sum + ((c.availableByType || {})[t] || 0), 0) : 0;
            const small = document.querySelector(`[data-type-count="${t}"]`);
            if (small) small.textContent = "";
            const input = typeInputs().find((i) => i.value === t);
            if (input) {
                // Mặc định chỉ Nhiều lựa chọn; loại hình khác do giảng viên chủ động tích thêm
                if (!n) input.checked = false;
                else if (input.disabled) input.checked = t === "NHIEU_LUA_CHON";
                input.disabled = !n;
            }
        });
    }
    /* Tính lại số câu có / đủ câu theo loại hình đang chọn */
    function applyTypes(m) {
        if (!m) return;
        const types = selectedTypes();
        m.cells.forEach((c) => {
            c.available = types.reduce((sum, t) => sum + ((c.availableByType || {})[t] || 0), 0);
        });
        m.noType = !types.length;
        m.ready =
            !m.noType &&
            m.cells.length > 0 &&
            Number(m.allocated) === Number(m.totalQuestions) &&
            m.cells.every((c) => c.requiredCount <= c.available);
    }

    // Cho bấm Sinh đề khi ma trận hợp lệ và đã chọn loại hình; thiếu câu thì báo cụ thể lúc bấm
    function canGenerate() {
        const m = state.matrix;
        return Boolean(
            m && !m.noType && m.cells.length && Number(m.allocated) === Number(m.totalQuestions),
        );
    }

    function updateConfig() {
        // Hiện tùy chọn khi ma trận hợp lệ (đủ ô, đúng tổng); đủ câu hay không tùy loại hình đang chọn
        const m = state.matrix;
        const valid = Boolean(m && m.cells.length && Number(m.allocated) === Number(m.totalQuestions));
        el.configBox.classList.toggle("d-none", !valid);
        el.generateBtn.disabled = state.busy || !canGenerate();
        updateCountHint();
    }

    function renderMatrixInfo() {
        const m = state.matrix;
        updateTypeCounts(m);
        applyTypes(m);
        updateConfig();
        if (!m) {
            el.matrixInfo.innerHTML =
                visibleMatrices().length || (isMid() && !state.midCourseId)
                    ? ""
                    : isMid()
                      ? '<div class="sd-status"><i class="bi bi-ui-checks-grid"></i><div>Bạn chưa lập ma trận giữa kỳ cho học phần này. Bấm <b>Thiết lập ma trận mới</b> để tích chương và nhập số câu.</div></div>'
                      : '<div class="sd-status is-bad"><i class="bi bi-hourglass-split"></i><div>Chưa có ma trận đề thi kết thúc cho học phần bạn được phân công giảng dạy. Liên hệ quản trị viên.</div></div>';
            renderIdle();
            return;
        }
        fillDefaultName(m);
        const lv = levelTotals(m.cells);
        el.matrixInfo.innerHTML = `
            <div class="sd-summary">
                <span class="sd-pill">Học phần <b>${esc(m.courseCode)}</b></span>
                <span class="sd-pill"><b>${esc(m.totalQuestions)}</b> câu / đề</span>
                <span class="sd-pill"><b>${esc(m.durationMinutes)}</b> phút</span>
                <span class="sd-pill">Dễ <b>${lv.DE}</b> · TB <b>${lv.TRUNG_BINH}</b> · Khó <b>${lv.KHO}</b></span>
                ${m.examCount ? `<span class="sd-pill">Đã sinh <b>${esc(m.examCount)}</b> đề</span>` : ""}
            </div>
            ${
                m.noType
                    ? '<div class="sd-status is-bad"><i class="bi bi-exclamation-triangle-fill"></i><div>Chọn ít nhất một loại hình câu hỏi.</div></div>'
                    : ""
            }
`;
        updateConfig();
        renderIdle();
    }

    /* Cột phải trước khi sinh: cấu trúc đề theo CĐR × mức độ */
    function renderIdle() {
        const body = document.getElementById("sdIdleBody");
        if (!body) return;
        const m = state.matrix;
        if (!m) {
            body.innerHTML = '<div class="sd-idle-empty"><i class="bi bi-grid-3x3"></i><span>Chọn ma trận đề để xem cấu trúc đề.</span></div>';
            return;
        }
        const rows = new Map();
        m.cells.forEach((c) => {
            const key = c.groupCode || c.outcomeCode || c.chapterCode;
            if (!rows.has(key))
                rows.set(key, {
                    code: key,
                    content: (isMid() ? c.chapterName : c.outcomeContent) || "",
                    chapters: isMid() ? "" : c.chapterCode || "",
                    DE: 0, TRUNG_BINH: 0, KHO: 0, lack: false,
                });
            const r = rows.get(key);
            if (r[c.difficulty] !== undefined) r[c.difficulty] += Number(c.requiredCount);
        });
        const list = [...rows.values()].sort((a, b) => String(a.code).localeCompare(String(b.code)));
        const sum = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        list.forEach((r) => ["DE", "TRUNG_BINH", "KHO"].forEach((k) => (sum[k] += r[k])));
        const cell = (n) => (n ? n : '<span class="sd-idle-zero">–</span>');
        body.innerHTML = `
            <div class="table-responsive"><table class="sd-idle-table">
                <thead><tr><th>${esc(groupLabel())}</th><th>${isMid() ? "Tên chương" : "Nội dung · Chương"}</th><th class="num">Dễ</th><th class="num">TB</th><th class="num">Khó</th><th class="num">Tổng</th></tr></thead>
                <tbody>${list
                    .map(
                        (r) => `<tr class="${r.lack ? "is-lack" : ""}">
                        <td><span class="sd-idle-code">${esc(r.code)}</span></td>
                        <td><div>${esc(r.content || "—")}</div><small>${esc(r.chapters)}</small></td>
                        <td class="num">${cell(r.DE)}</td><td class="num">${cell(r.TRUNG_BINH)}</td><td class="num">${cell(r.KHO)}</td>
                        <td class="num"><strong>${r.DE + r.TRUNG_BINH + r.KHO}</strong></td></tr>`,
                    )
                    .join("")}</tbody>
                <tfoot><tr><td></td><td>Tổng cộng</td><td class="num">${sum.DE}</td><td class="num">${sum.TRUNG_BINH}</td><td class="num">${sum.KHO}</td>
                    <td class="num">${sum.DE + sum.TRUNG_BINH + sum.KHO}</td></tr></tfoot>
            </table></div>
            <div class="sd-idle-next"><i class="bi bi-magic"></i><span>Thiết lập ở bước 2 bên dưới rồi bấm <b>Sinh đề</b>, đề sẽ hiện ở bước 3.</span></div>`;
    }

    function clampCount(n) {
        return Math.min(MAX_EXAMS, Math.max(1, Number.isFinite(n) ? Math.round(n) : 1));
    }

    function updateCountHint() {
        const n = Number(el.examCount.value);
        el.countMinus.disabled = n <= 1;
        el.countPlus.disabled = n >= MAX_EXAMS;
        if (!canGenerate()) {
            el.countHint.textContent = "";
            return;
        }
        // Cách B: 1 đề gốc + n mã đề hoán vị từ đề gốc
        if (!el.optShuffleQ.checked && !el.optShuffleO.checked) {
            el.countHint.className = "sd-hint is-warn";
            el.countHint.textContent = "Bật ít nhất một kiểu trộn để tạo mã đề hoán vị.";
            return;
        }
        el.countHint.className = "sd-hint";
        el.countHint.textContent = "";
    }

    function updateOptSummary() {
        const on = [el.optShuffleQ, el.optShuffleO, el.optLessUsed].filter((x) => x.checked).length;
        el.optSummary.textContent = on === 3 ? "(đang bật cả 3)" : on === 0 ? "(đang tắt hết)" : `(đang bật ${on}/3)`;
    }

    async function loadMatrices(keepId) {
        const r = await request(API.matrices);
        state.matrices = Array.isArray(r.matrices) ? r.matrices : [];
        const id = keepId ?? (state.matrix ? state.matrix.id : null);
        // Mở từ đường dẫn ?matrixId= của ma trận giữa kỳ: chuyển sang nhánh giữa kỳ
        const wanted = id != null ? state.matrices.find((m) => String(m.id) === String(id)) : null;
        if (wanted && wanted.kind && wanted.kind !== state.kind) setKind(wanted.kind, wanted.courseId);
        else if (wanted && isMid()) state.midCourseId = String(wanted.courseId);
        state.matrix = pickMatrix(id);
        fillMatrixSelect();
        renderMatrixInfo();
    }

    /* ---------------- Nhánh thi giữa kỳ ---------------- */
    function setKind(kind, courseId) {
        state.kind = kind === "GIUA_KY" ? "GIUA_KY" : "CUOI_KY";
        document.querySelectorAll("#kindTabs [data-kind]").forEach((b) => {
            const on = b.dataset.kind === state.kind;
            b.classList.toggle("is-active", on);
            b.setAttribute("aria-selected", String(on));
        });
        el.midBox.classList.toggle("d-none", !isMid());
        if (courseId != null) state.midCourseId = String(courseId);
        if (isMid() && !state.midCourseId && state.courses.length === 1) state.midCourseId = String(state.courses[0].id);
        el.midCourse.value = state.midCourseId;
        el.examName.placeholder = KIND_TEXT[state.kind].hint;
        el.typeBox.classList.toggle("d-none", !isMid());
        el.typeFinalNote.classList.toggle("d-none", isMid());
        closeBuilder();
    }

    function refreshMatrixPicker() {
        state.matrix = pickMatrix(state.matrix ? state.matrix.id : null);
        fillMatrixSelect();
        renderMatrixInfo();
    }

    async function loadCourses() {
        const r = await request(API.courses);
        state.courses = Array.isArray(r.courses) ? r.courses : [];
        el.midCourse.innerHTML = state.courses.length
            ? '<option value="">— Chọn học phần —</option>' +
              state.courses.map((c) => `<option value="${esc(c.id)}">${esc(c.code)} – ${esc(c.name)}</option>`).join("")
            : '<option value="">Chưa được phân công học phần nào</option>';
        if (state.courses.length === 1 && !state.midCourseId) state.midCourseId = String(state.courses[0].id);
        el.midCourse.value = state.midCourseId;
    }

    const midCourse = () => state.courses.find((c) => String(c.id) === String(state.midCourseId));

    async function openBuilder(editing) {
        if (!state.midCourseId) return;
        if (!(await confirmDiscard())) return;
        state.editing = editing || null;
        el.midError.classList.add("d-none");
        el.midRows.innerHTML = '<tr><td colspan="6" class="text-center text-secondary py-4">Đang tải chương...</td></tr>';
        el.midBuilder.classList.remove("d-none");
        el.midTitle.textContent = editing ? "Sửa ma trận thi giữa kỳ" : "Thiết lập ma trận thi giữa kỳ";
        const course = midCourse();
        el.midCourseName.innerHTML = course ? `Học phần <b>${esc(course.code)}</b>` : "";
        el.midName.value = editing ? editing.name : `Giữa kỳ ${course ? course.code : ""}`.trim();
        el.midMinutes.value = editing ? editing.durationMinutes : 45;
        try {
            const [ch, detail] = await Promise.all([
                request(`${API.midChapters}?courseId=${encodeURIComponent(state.midCourseId)}`),
                editing ? request(`${API.midterm}/${encodeURIComponent(editing.id)}`) : Promise.resolve(null),
            ]);
            state.midChapters = ch.chapters || [];
            const counts = new Map();
            (detail?.matrix?.cells || []).forEach((c) => counts.set(`${c.chapterId}|${c.difficulty}`, Number(c.count)));
            renderBuilderRows(counts);
            el.midBuilder.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (err) {
            el.midRows.innerHTML = `<tr><td colspan="6" class="text-center text-danger py-4">${esc(err.message)}</td></tr>`;
        }
    }

    function renderBuilderRows(counts) {
        if (!state.midChapters.length) {
            el.midRows.innerHTML =
                '<tr><td colspan="6" class="text-center text-secondary py-4">Học phần chưa có chương đang hoạt động. Liên hệ quản trị viên.</td></tr>';
            updateBuilderTotals();
            return;
        }
        el.midRows.innerHTML = state.midChapters
            .map((ch) => {
                const on = LEVELS.some((l) => counts.get(`${ch.id}|${l.key}`) > 0);
                return `<tr data-chapter="${esc(ch.id)}" class="${on ? "" : "is-off"}">
                    <td><input class="form-check-input" type="checkbox" id="midCh${esc(ch.id)}" ${on ? "checked" : ""} aria-label="Chọn chương ${esc(ch.code)}" /></td>
                    <td><label for="midCh${esc(ch.id)}"><span class="sd-idle-code">${esc(ch.code)}</span> ${esc(ch.name)}</label>
                        ${ch.outcomes ? `<small>CĐR ${esc(ch.outcomes)}</small>` : ""}</td>
                    ${LEVELS.map((l) => {
                        const n = counts.get(`${ch.id}|${l.key}`) || 0;
                        return `<td class="num"><input class="form-control form-control-sm" type="number" min="0" max="200" step="1"
                            data-level="${l.key}" value="${n}" ${on ? "" : "disabled"} aria-label="${esc(l.label)} – ${esc(ch.code)}" /></td>`;
                    }).join("")}
                    <td class="num"><strong data-row-total>0</strong></td>
                </tr>`;
            })
            .join("");
        updateBuilderTotals();
    }

    function builderCells() {
        const cells = [];
        el.midRows.querySelectorAll("tr[data-chapter]").forEach((tr) => {
            if (!tr.querySelector("input[type=checkbox]").checked) return;
            tr.querySelectorAll("input[data-level]").forEach((i) => {
                const count = Math.max(0, Math.round(Number(i.value) || 0));
                if (count) cells.push({ chapterId: Number(tr.dataset.chapter), difficulty: i.dataset.level, count });
            });
        });
        return cells;
    }

    function updateBuilderTotals() {
        const sum = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        let checked = 0;
        const rows = [...el.midRows.querySelectorAll("tr[data-chapter]")];
        rows.forEach((tr) => {
            const on = tr.querySelector("input[type=checkbox]").checked;
            if (on) checked++;
            tr.classList.toggle("is-off", !on);
            let rowSum = 0;
            tr.querySelectorAll("input[data-level]").forEach((i) => {
                i.disabled = !on;
                const n = on ? Math.max(0, Math.round(Number(i.value) || 0)) : 0;
                rowSum += n;
                sum[i.dataset.level] += n;
            });
            tr.querySelector("[data-row-total]").textContent = rowSum;
        });
        LEVELS.forEach((l) => (el[`midSum${l.key}`].textContent = sum[l.key]));
        const total = sum.DE + sum.TRUNG_BINH + sum.KHO;
        el.midSum.textContent = total;
        el.midAll.checked = rows.length > 0 && checked === rows.length;
        el.midAll.indeterminate = checked > 0 && checked < rows.length;
        el.midSave.disabled = state.busy || !total;
    }

    function closeBuilder() {
        state.editing = null;
        el.midBuilder.classList.add("d-none");
    }

    async function saveBuilder() {
        const cells = builderCells();
        const body = {
            courseId: Number(state.midCourseId),
            name: el.midName.value.replace(/\s+/g, " ").trim(),
            durationMinutes: Math.round(Number(el.midMinutes.value)),
            cells,
        };
        const errors = [];
        if (!body.name) errors.push("Hãy đặt tên cho ma trận.");
        if (!cells.length) errors.push("Hãy tích ít nhất một chương và nhập số câu.");
        if (errors.length) {
            el.midError.innerHTML = `<i class="bi bi-exclamation-triangle-fill"></i><div>${errors.map(esc).join("<br>")}</div>`;
            el.midError.classList.remove("d-none");
            return;
        }
        el.midError.classList.add("d-none");
        el.midSave.disabled = true;
        try {
            const editing = state.editing;
            const r = await request(editing ? `${API.midterm}/${encodeURIComponent(editing.id)}` : API.midterm, {
                method: editing ? "PUT" : "POST",
                body: JSON.stringify(body),
            });
            closeBuilder();
            await loadMatrices(r.id);
            showMessage(r.message || "Đã lưu ma trận giữa kỳ.");
        } catch (err) {
            el.midError.innerHTML = `<i class="bi bi-exclamation-triangle-fill"></i><div>${esc(err.message)}${
                err.details?.length ? `<ul class="mb-0">${err.details.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : ""
            }</div>`;
            el.midError.classList.remove("d-none");
        } finally {
            updateBuilderTotals();
        }
    }

    async function deleteMidterm() {
        const m = state.matrix;
        if (!m || !isMid()) return;
        if (!await QMDialog.confirm(`Xoá ma trận "${m.name}"?`)) return;
        if (!(await confirmDiscard())) return;
        try {
            const r = await request(`${API.midterm}/${encodeURIComponent(m.id)}`, { method: "DELETE" });
            state.matrix = null;
            closeBuilder();
            await loadMatrices(null);
            showMessage(r.message || "Đã xoá ma trận.");
        } catch (err) {
            showMessage(err.message, "danger");
        }
    }

    const EXAM_NAME_HINTS = ["Thi kết thúc học phần", "Thi kết thúc học phần – lần 2", "Thi giữa kỳ"];

    async function confirmDiscard() {
        if (state.exams.length && !await QMDialog.confirm("Bỏ các đề chưa lưu?")) return false;
        state.exams = [];
        renderPreview();
        hideMessage();
        el.doneCard.classList.add("d-none");
        return true;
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

    function renderOptions(q, show) {
        const options =
            q.options && typeof q.options === "object" ? q.options : {};
        const answer = q.answer && typeof q.answer === "object" ? q.answer : {};
        const tick =
            ' <i class="bi bi-check-circle-fill" aria-label="Đáp án đúng"></i>';

        if (q.type === "DUNG_SAI") {
            const keys = orderedKeys(q, Object.keys(options));
            if (!keys.length) return "";
            return `<ul class="sd-opts">${keys
                .map(
                    (k, i) =>
                        `<li><b>${letter(i).toLowerCase()})</b> ${esc(options[k])}${
                            show
                                ? ` <span class="sd-tf ${answer[k] === true ? "is-true" : "is-false"}">${answer[k] === true ? "Đúng" : "Sai"}</span>`
                                : ""
                        }</li>`,
                )
                .join("")}</ul>`;
        }
        if (q.type === "GHEP_HOP") {
            const left = options.cot_trai || {};
            const right = options.cot_phai || {};
            const leftKeys = Object.keys(left);
            const rightKeys = orderedKeys(q, Object.keys(right));
            if (!leftKeys.length) return "";
            const pairs = leftKeys
                .map((k, i) => {
                    const pos = rightKeys.indexOf(String(answer[k]));
                    return `${i + 1} – ${pos >= 0 ? letter(pos).toLowerCase() : "?"}`;
                })
                .join(" · ");
            return `<div class="sd-match">
                    <ul class="sd-opts">${leftKeys.map((k, i) => `<li><b>${i + 1}.</b> ${esc(left[k])}</li>`).join("")}</ul>
                    <ul class="sd-opts">${rightKeys.map((k, i) => `<li><b>${letter(i).toLowerCase()})</b> ${esc(right[k])}</li>`).join("")}</ul>
                </div>${show ? `<div class="sd-key">Đáp án: ${esc(pairs)}</div>` : ""}`;
        }
        if (q.type === "DIEN_KHUYET") {
            const list = Array.isArray(answer.dap_an)
                ? answer.dap_an
                : answer.dap_an != null
                  ? [answer.dap_an]
                  : [];
            return show && list.length
                ? `<div class="sd-key">Đáp án: ${list.map((a) => esc(a)).join(" · ")}</div>`
                : "";
        }
        // NHIEU_LUA_CHON
        const keys = orderedKeys(q, Object.keys(options));
        if (!keys.length) return "";
        const correct = Array.isArray(answer.dap_an)
            ? answer.dap_an.map(String)
            : [String(answer.dap_an)];
        return `<ul class="sd-opts">${keys
            .map((k, i) => {
                const ok = show && correct.includes(k);
                return `<li class="${ok ? "is-correct" : ""}"><b>${letter(i)}.</b> ${esc(options[k])}${ok ? tick : ""}</li>`;
            })
            .join("")}</ul>`;
    }

    /* Số mã đề mà mỗi câu xuất hiện, để chỉ ra câu dùng chung */
    function usageAcrossExams() {
        const seen = new Map();
        state.exams.forEach((e) =>
            e.questions.forEach((q) =>
                seen.set(String(q.id), (seen.get(String(q.id)) || 0) + 1),
            ),
        );
        return seen;
    }

    /* Thống kê câu trùng: đề gốc (và mọi mã đề, cùng bộ câu) so với các đề đã duyệt trước */
    function renderReuse() {
        const r = state.reuse;
        if (!r || !r.total) {
            el.reuseBox.innerHTML = "";
            el.reuseBox.classList.add("d-none");
            return;
        }
        el.reuseBox.classList.remove("d-none");
        const pct = (n, t) => (t ? Math.round((100 * n) / t) : 0);
        const lvCell = (g, key) => {
            const x = g.levels[key];
            return x ? `${x.reused}/${x.total}` : "–";
        };
        el.reuseBox.innerHTML = `
            <summary>
                <i class="bi bi-intersect"></i> Thống kê câu trùng
                ${
                    r.reused
                        ? `<span class="sd-flag is-warn">${r.reused}/${r.total} câu (${pct(r.reused, r.total)}%) đã từng ra ở đề đã duyệt</span>`
                        : '<span class="sd-flag is-ok"><i class="bi bi-check-circle-fill"></i> Không trùng câu nào với các đề đã duyệt</span>'
                }
            </summary>
            <div class="sd-reuse-grid">
                <div><span>Tổng số câu</span><strong>${r.total}</strong></div>
                <div><span>Câu mới (chưa từng ra đề)</span><strong>${r.fresh}</strong></div>
                <div><span>Câu trùng đề cũ</span><strong>${r.reused}</strong></div>
                <div><span>Tỉ lệ trùng</span><strong>${pct(r.reused, r.total)}%</strong></div>
                <div><span>Trùng giữa các mã đề đợt này</span><strong>100%</strong></div>
            </div>
            ${
                r.batches.length
                    ? `<h4>Trùng theo từng đợt đề đã duyệt</h4>
                <table><thead><tr><th>Đề đã duyệt</th><th>Duyệt lúc</th><th>Mã đề</th><th class="num">Số câu trùng</th><th class="num">Tỉ lệ</th></tr></thead>
                <tbody>${r.batches
                    .map(
                        (b) => `<tr><td>${esc(b.examName)}</td><td>${esc(b.approvedAt || "—")}</td><td><span class="sd-q-meta">${esc(b.versions)}</span></td>
                        <td class="num"><strong>${b.count}</strong></td><td class="num">${pct(b.count, r.total)}%</td></tr>`,
                    )
                    .join("")}</tbody></table>`
                    : ""
            }
            <h4>Theo ${esc(groupLabel())} và mức độ (số câu trùng / số câu trong đề)</h4>
            <table><thead><tr><th>${esc(groupLabel())}</th><th class="num">Dễ</th><th class="num">TB</th><th class="num">Khó</th><th class="num">Tổng</th></tr></thead>
            <tbody>${r.byOutcome
                .map(
                    (g) => `<tr><td><strong>${esc(g.outcomeCode)}</strong></td><td class="num">${lvCell(g, "DE")}</td><td class="num">${lvCell(g, "TRUNG_BINH")}</td>
                    <td class="num">${lvCell(g, "KHO")}</td><td class="num"><strong>${g.reused}/${g.total}</strong></td></tr>`,
                )
                .join("")}</tbody></table>
`;
        el.reuseBox.toggleAttribute("data-clean", !r.reused);
    }

    async function refreshReuse() {
        const base = state.exams[0];
        if (!base || !state.matrix) return;
        try {
            const r = await post(API.reuse, {
                matrixId: state.matrix.id,
                questions: base.questions.map((q) => ({
                    id: q.id,
                    outcomeCode: q.outcomeCode,
                    groupCode: q.groupCode || q.outcomeCode,
                    difficulty: q.difficulty,
                })),
            });
            state.reuse = r.reuse;
        } catch {
            state.reuse = null;
        }
        renderPreview();
    }

    function renderPreview() {
        const has = state.exams.length > 0;
        el.previewPanel.classList.toggle("d-none", !has);
        if (!has) return;
        state.active = Math.min(state.active, state.exams.length - 1);

        const seen = usageAcrossExams();
        el.examTabs.innerHTML = state.exams
            .map(
                (e, i) =>
                    `<button type="button" role="tab" class="sd-tab ${i === state.active ? "is-active" : ""}" data-exam="${i}" aria-selected="${i === state.active}">${esc(e.label || `Mã đề ${i + 1}`)}</button>`,
            )
            .join("");
        el.examTabs.classList.toggle("d-none", state.exams.length < 2);
        const base = state.exams[0];

        renderReuse();
        const exam = state.exams[state.active];
        const lv = levelTotals(exam.questions.map((q) => ({ difficulty: q.difficulty, requiredCount: 1 })));
        const shared = exam.questions.filter((q) => seen.get(String(q.id)) > 1).length;
        el.examSummary.innerHTML = `
            <span><strong>${exam.questions.length}</strong> câu</span>
            ${LEVELS.map((l) => `<span class="sd-chip lv-${l.key}">${l.label} ${lv[l.key]}</span>`).join("")}
            ${
                exam.isBase
                    ? `<span class="sd-flag is-ok"><i class="bi bi-file-earmark-text"></i> Đề gốc: câu xếp theo ${esc(groupLabel())} → mức độ, phương án giữ nguyên</span>`
                    : base && base.isBase
                      ? `<span class="sd-flag is-ok"><i class="bi bi-shuffle"></i> Hoán vị từ đề gốc · đáp án khác đề gốc ${esc(exam.answerDiffBase)}% · khác bản gần nhất ${esc(exam.answerDiffMin)}%</span>`
                      : state.exams.length > 1 && shared
                        ? `<span class="sd-flag is-warn"><i class="bi bi-intersect"></i> ${shared} câu trùng với mã đề khác</span>`
                        : ""
            }`;

        el.questionList.innerHTML = exam.questions
            .map(
                (q, i) => `<li class="sd-q">
                    <div class="sd-q-head">
                        <span class="sd-q-no">Câu ${i + 1}</span>
                        <span class="sd-chip lv-${esc(q.difficulty)}">${esc(LEVEL_LABEL[q.difficulty] || q.difficulty)}</span>
                        <span class="sd-q-meta">${esc(q.chapterName)}${q.outcomeCode ? ` · ${esc(q.outcomeCode)}` : ""}</span>
                        ${
                            state.reuse?.questions?.[q.id]
                                ? `<span class="sd-reused-tag" title="${esc(state.reuse.questions[q.id].join("; "))}"><i class="bi bi-clock-history"></i> Đã ra đề ${state.reuse.questions[q.id].length} lần</span>`
                                : ""
                        }
                        <button type="button" class="sd-swap" data-swap="${i}" title="Đổi bằng câu khác cùng chương, CĐR và mức độ"><i class="bi bi-arrow-repeat"></i> Đổi câu</button>
                    </div>
                    <div class="sd-q-text">${esc(q.content)}</div>
                    ${renderOptions(q, state.showAnswers)}
                </li>`,
            )
            .join("");

        el.saveBtn.innerHTML = `<i class="bi bi-patch-check"></i> Duyệt và lưu ${saveLabel()}`;
    }

    function saveLabel() {
        const n = state.exams.length;
        return state.exams[0]?.isBase ? `đề gốc + ${n - 1} mã đề` : `${n} mã đề`;
    }

    /* ---------------- Thao tác ---------------- */
    function setBusy(busy) {
        state.busy = busy;
        [el.generateBtn, el.regenBtn, el.saveBtn, el.matrixSelect, el.midCourse].forEach((b) => (b.disabled = busy));
        if (!busy) el.generateBtn.disabled = !canGenerate();
    }

    async function generate() {
        if (state.busy || !canGenerate()) return;
        if (!requireExamName()) return;
        const count = clampCount(Number(el.examCount.value));
        el.examCount.value = count;
        hideMessage();
        el.doneCard.classList.add("d-none");
        setBusy(true);
        const btn = state.exams.length ? el.regenBtn : el.generateBtn;
        const old = btn.innerHTML;
        btn.innerHTML = '<span class="spinner-border spinner-border-sm" aria-hidden="true"></span> Đang sinh đề...';
        try {
            const r = await post(API.generate, {
                matrixId: state.matrix.id,
                count,
                shuffleQuestions: el.optShuffleQ.checked,
                shuffleOptions: el.optShuffleO.checked,
                preferLessUsed: el.optLessUsed.checked,
                types: selectedTypes(),
            });
            state.genTypes = selectedTypes();
            state.exams = r.exams || [];
            state.seed = r.seed || "";
            state.reuse = r.reuse || null;
            state.active = 0;
            renderPreview();
            el.previewPanel.scrollIntoView({ behavior: "smooth", block: "start" });
        } catch (err) {
            showMessage(
                err.status === 409 && err.details?.length ? "Ngân hàng không đủ câu để sinh đề:" : `Không sinh được đề: ${err.message}`,
                "danger",
                err.details || [],
            );
            if (err.status === 409) loadMatrices().catch(() => {});
        } finally {
            btn.innerHTML = old;
            setBusy(false);
        }
    }

    async function swapQuestion(index, btn) {
        const exam = state.exams[state.active];
        const q = exam && exam.questions[index];
        if (!q || state.busy) return;
        btn.disabled = true;
        try {
            // Cách B: đổi câu ở một bản thì đổi ở đề gốc và mọi mã đề (cùng vị trí của câu đó trong từng bản)
            const variants = state.exams.filter((e) => !e.isBase).length;
            const r = await post(API.swap, {
                matrixId: state.matrix.id,
                questionId: q.id,
                excludeIds: state.exams[0].questions.map((x) => x.id),
                shuffleOptions: el.optShuffleO.checked,
                variants,
                types: state.genTypes || selectedTypes(),
            });
            let v = 0;
            state.exams.forEach((e) => {
                const at = e.questions.findIndex((x) => String(x.id) === String(q.id));
                if (at < 0) return;
                e.questions[at] = e.isBase
                    ? { ...r.question }
                    : { ...r.question, optionOrder: (r.optionOrders || [])[v++] || r.question.optionOrder };
            });
            renderPreview();
            refreshReuse();
        } catch (err) {
            showMessage(err.message, "warning");
            btn.disabled = false;
        }
    }

    /* Tên đề điền sẵn theo loại kỳ thi + tên môn; giảng viên sửa tay thì giữ nguyên tên đã sửa */
    let autoName = "";
    function fillDefaultName(m) {
        const name = `${m.kind === "GIUA_KY" ? "Giữa kỳ" : "Thi kết thúc môn"} ${m.courseName || m.courseCode}`.trim();
        const cur = examNameValue();
        if (!cur || cur === autoName) {
            el.examName.value = name;
            el.examName.classList.remove("is-invalid");
        }
        autoName = name;
    }

    function examNameValue() {
        return el.examName.value.replace(/\s+/g, " ").trim();
    }

    // Tên đề thi là bắt buộc trước khi sinh và lưu
    function requireExamName() {
        const ok = Boolean(examNameValue());
        el.examName.classList.toggle("is-invalid", !ok);
        if (!ok) {
            showMessage("Hãy nhập tên đề thi.", "warning");
            el.examName.scrollIntoView({ behavior: "smooth", block: "center" });
            el.examName.focus({ preventScroll: true });
        }
        return ok;
    }

    async function save() {
        if (!state.exams.length || state.busy) return;
        if (!requireExamName()) return;
        if (
            !await QMDialog.confirm(
                `Duyệt và lưu ${saveLabel()}?`,
            )
        )
            return;
        hideMessage();
        setBusy(true);
        try {
            const r = await post(API.save, {
                matrixId: state.matrix.id,
                examName: examNameValue(),
                exams: state.exams.map((e) => ({
                    isBase: Boolean(e.isBase),
                    questions: e.questions.map((q) => ({ id: q.id, optionOrder: q.optionOrder })),
                })),
            });
            const saved = r.exams || [];
            state.exams = [];
            renderPreview();
            const savedBase = saved.some((x) => x.isBase);
            el.doneTitle.textContent = `Đã duyệt và lưu cố định ${savedBase ? `đề gốc + ${saved.length - 1} mã đề` : `${saved.length} mã đề`} – ${examNameValue()}`;
            el.doneCodes.innerHTML = saved
                .map((s) => `<a href="/dethi.html?id=${encodeURIComponent(s.id)}" title="Xem và in đề ${esc(s.versionCode)}">Mã đề ${esc(s.versionCode)}${s.isBase ? " (đề gốc)" : ""}</a>`)
                .join("");
            el.donePrint.href = saved.length ? `/dethi.html?id=${encodeURIComponent(saved[0].id)}` : "/dethi.html";
            el.doneCard.classList.remove("d-none");
            el.doneCard.scrollIntoView({ behavior: "smooth", block: "center" });
            loadMatrices().catch(() => {});
        } catch (err) {
            showMessage(`Không lưu được đề: ${err.message}`, "danger", err.details || []);
        } finally {
            setBusy(false);
        }
    }

    function bindEvents() {
        el.matrixSelect.addEventListener("change", async () => {
            if (!(await confirmDiscard())) {
                el.matrixSelect.value = state.matrix ? String(state.matrix.id) : "";
                return;
            }
            state.matrix = visibleMatrices().find((m) => String(m.id) === el.matrixSelect.value) || null;
            closeBuilder();
            fillMatrixSelect();
            renderMatrixInfo();
        });
        el.kindTabs.addEventListener("click", async (e) => {
            const btn = e.target.closest("[data-kind]");
            if (!btn || btn.dataset.kind === state.kind || state.busy) return;
            if (!(await confirmDiscard())) return;
            setKind(btn.dataset.kind);
            state.matrix = null;
            refreshMatrixPicker();
        });
        el.midCourse.addEventListener("change", async () => {
            if (!(await confirmDiscard())) {
                el.midCourse.value = state.midCourseId;
                return;
            }
            state.midCourseId = el.midCourse.value;
            state.matrix = null;
            closeBuilder();
            refreshMatrixPicker();
        });
        el.midNew.addEventListener("click", () => openBuilder(null));
        el.midEdit.addEventListener("click", () => state.matrix && openBuilder(state.matrix));
        el.midDelete.addEventListener("click", deleteMidterm);
        el.midCancel.addEventListener("click", closeBuilder);
        el.midSave.addEventListener("click", saveBuilder);
        el.midAll.addEventListener("change", () => {
            el.midRows.querySelectorAll("tr[data-chapter] input[type=checkbox]").forEach((c) => (c.checked = el.midAll.checked));
            updateBuilderTotals();
        });
        el.midRows.addEventListener("input", updateBuilderTotals);
        el.midRows.addEventListener("change", updateBuilderTotals);
        el.countMinus.addEventListener("click", () => {
            el.examCount.value = clampCount(Number(el.examCount.value) - 1);
            updateCountHint();
        });
        el.countPlus.addEventListener("click", () => {
            el.examCount.value = clampCount(Number(el.examCount.value) + 1);
            updateCountHint();
        });
        el.examCount.addEventListener("input", updateCountHint);
        el.examCount.addEventListener("change", () => {
            el.examCount.value = clampCount(Number(el.examCount.value));
            updateCountHint();
        });
        typeInputs().forEach((x) => x.addEventListener("change", renderMatrixInfo));
        [el.optShuffleQ, el.optShuffleO, el.optLessUsed].forEach((x) =>
            x.addEventListener("change", () => {
                updateOptSummary();
                updateCountHint();
            }),
        );
        el.generateBtn.addEventListener("click", generate);
        el.regenBtn.addEventListener("click", generate);
        el.saveBtn.addEventListener("click", save);
        el.examName.addEventListener("input", () => {
            if (examNameValue()) el.examName.classList.remove("is-invalid");
        });
        el.doneAgain.addEventListener("click", () => {
            el.doneCard.classList.add("d-none");
            el.setupCard.scrollIntoView({ behavior: "smooth", block: "start" });
        });
        el.showAnswers.addEventListener("change", () => {
            state.showAnswers = el.showAnswers.checked;
            renderPreview();
        });
        el.examTabs.addEventListener("click", (e) => {
            const tab = e.target.closest("[data-exam]");
            if (!tab) return;
            state.active = Number(tab.dataset.exam);
            renderPreview();
        });
        el.questionList.addEventListener("click", (e) => {
            const btn = e.target.closest("[data-swap]");
            if (btn) swapQuestion(Number(btn.dataset.swap), btn);
        });
        // Nhắc khi rời trang mà còn mã đề chưa lưu
        window.addEventListener("beforeunload", (e) => {
            if (!state.exams.length) return;
            e.preventDefault();
            e.returnValue = "";
        });
    }

    /* ---------------- Khởi động ---------------- */
    async function init() {
        const ids = [
            "matrixBox", "examName", "examNameHints",
            "pageMessage", "setupCard", "matrixSelect", "matrixInfo", "configBox", "examCount",
            "countMinus", "countPlus", "countHint", "optSummary", "optShuffleQ", "optShuffleO", "reuseBox",
            "optLessUsed", "generateBtn", "previewPanel", "examTabs", "examSummary", "showAnswers",
            "questionList", "regenBtn", "saveBtn", "doneCard", "doneTitle", "doneCodes", "donePrint", "doneAgain",
            "matrixLabel", "kindTabs", "midBox", "midCourse", "midActions", "midNew", "midEdit", "midDelete",
            "midBuilder", "midTitle", "midCourseName", "midName", "midMinutes", "midAll", "midRows", "midError",
            "midCancel", "midSave", "midSumDE", "midSumTRUNG_BINH", "midSum", "midSumKHO",
            "typeBox", "typeFinalNote",
        ];
        ids.forEach((id) => (el[id] = $(id)));
        const missing = ids.filter((id) => !el[id]);
        if (missing.length) {
            const text = `sinhde.html và sinhde.js không cùng phiên bản (thiếu: ${missing.join(", ")}). Hãy thay cả hai file rồi bấm Ctrl+F5.`;
            console.error("[sinhde]", text);
            if (el.pageMessage) {
                el.pageMessage.className = "alert alert-danger";
                el.pageMessage.textContent = text;
            }
            return;
        }
        bindEvents();
        updateOptSummary();
        el.examNameHints.innerHTML = EXAM_NAME_HINTS.map((h) => `<option value="${esc(h)}"></option>`).join("");
        const wanted = new URLSearchParams(window.location.search).get("matrixId");
        // Có ?matrixId= (từ trang Ma trận đề) thì chọn sẵn ma trận đó
        try {
            await loadCourses();
        } catch (err) {
            el.midCourse.innerHTML = '<option value="">Không tải được học phần</option>';
        }
        if (new URLSearchParams(window.location.search).get("kind") === "GIUA_KY") setKind("GIUA_KY");
        try {
            await loadMatrices(wanted);
        } catch (err) {
            el.matrixSelect.innerHTML = '<option value="">Không tải được ma trận</option>';
            showMessage(`Không tải được ma trận: ${err.message}`, "danger");
        }
    }

    function start() {
        init().catch((err) => {
            console.error("[sinhde] Lỗi khởi động:", err);
            const box = $("pageMessage");
            if (box) {
                box.className = "alert alert-danger";
                box.textContent = `Trang gặp lỗi khi khởi động: ${err.message}. Mở Console (F12) để xem chi tiết.`;
            }
        });
    }

    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
    else start();
})();
