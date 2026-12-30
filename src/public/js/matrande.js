/* =====================================================================
   matrande.js — Trang Ma trận đề của giảng viên (CHỈ XEM)

   Ma trận do khoa / bộ môn ban hành, quản trị viên import ở /admin/matran.html.
   Giảng viên xem ma trận của học phần mình được phân công, kiểm tra ngân hàng đủ câu
   cho từng ô, tải file ma trận và chuyển sang trang Sinh đề.

   GET /api/matrande/options/courses   học phần đang hoạt động của giảng viên
   GET /api/matrande                   ma trận đang áp dụng / đã lưu trữ (không có bản nháp)
   GET /api/matrande/:id/detail        { matrix, rows, questions, exams }
   GET /api/matrande/:id/export        file .xlsx theo mẫu ma trận đề thi

   Tab "Ma trận giữa kỳ của tôi": ma trận giảng viên tự lập (chỉ người lập thấy)
   GET /api/sinhde/matrices (kind GIUA_KY) · GET /api/sinhde/midterm/chapters?courseId=
   GET/POST/PUT/DELETE /api/sinhde/midterm[/:id]
   ===================================================================== */
(() => {
    "use strict";

    const API = {
        courses: "/api/matrande/options/courses",
        availability: (courseId, type) =>
            `/api/matrande/availability?courseId=${encodeURIComponent(courseId)}&type=${encodeURIComponent(type)}`,
        list: "/api/matrande",
        item: (id) => `/api/matrande/${encodeURIComponent(id)}`,
        detail: (id) => `/api/matrande/${encodeURIComponent(id)}/detail`,
        exportFile: (id) => `/api/matrande/${encodeURIComponent(id)}/export`,
        generate: (id) => `/sinhde.html?matrixId=${encodeURIComponent(id)}`,
        mineList: "/api/sinhde/matrices",
        mineCourses: "/api/sinhde/courses",
        mineChapters: (courseId) => `/api/sinhde/midterm/chapters?courseId=${encodeURIComponent(courseId)}`,
        mine: (id) => (id ? `/api/sinhde/midterm/${encodeURIComponent(id)}` : "/api/sinhde/midterm"),
    };

    const LEVELS = [
        { key: "DE", label: "Dễ" },
        { key: "TRUNG_BINH", label: "Trung bình" },
        { key: "KHO", label: "Khó" },
    ];

    const STATUS = {
        DANG_SU_DUNG: { label: "Đang áp dụng", cls: "st-ready" },
        NHAP: { label: "Bản nháp", cls: "st-draft" },
        DA_LUU_TRU: { label: "Đã lưu trữ", cls: "st-archived" },
    };

    const TYPE_LABEL = {
        NHIEU_LUA_CHON: "Nhiều lựa chọn",
        DUNG_SAI: "Đúng / Sai",
        GHEP_HOP: "Ghép hợp",
        DIEN_KHUYET: "Điền khuyết",
    };

    /* ---------------- Trạng thái ---------------- */
    const state = {
        tab: "KHOA", // KHOA: ma trận thi kết thúc của khoa · MINE: ma trận giữa kỳ tự lập
        courses: [],
        blueprints: [],
        mine: [],
        mineCourses: [],
        editing: null,
    };
    const isMine = () => state.tab === "MINE";
    // Ma trận tạo trong 7 ngày gần đây: nhãn "Mới", xếp lên đầu; ma trận vừa lưu thì nháy sáng
    const NEW_DAYS = 7;
    const isNew = (m) => m.createdAt && Date.now() - new Date(m.createdAt).getTime() < NEW_DAYS * 86400000;
    let justId = null;
    const newestFirst = (list) =>
        [...list].sort((a, b) => Number(isNew(b)) - Number(isNew(a)) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const rowAttrs = (m) =>
        `data-row="${esc(m.id)}" class="${isNew(m) ? "is-new" : ""}${justId != null && String(m.id) === String(justId) ? " is-just" : ""}"`;
    const newTag = (m) => (isNew(m) ? '<span class="qm-new">Mới</span>' : "");
    const currentList = () => (isMine() ? state.mine : state.blueprints);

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
    const cellKey = (linkId, level) => `${linkId}|${level}`;
    const toInt = (v) => {
        const n = Number.parseInt(String(v).replace(/[^\d]/g, ""), 10);
        return Number.isFinite(n) && n > 0 ? n : 0;
    };

    /* ---------------- Gọi API ---------------- */
    async function request(url, options = {}) {
        // Tự hủy sau 10 giây để trang không bị treo khi máy chủ không phản hồi
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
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
        if (!body && res.status !== 204) {
            throw new Error(
                "Máy chủ trả về trang HTML thay vì dữ liệu: route chưa được gắn hoặc chưa khởi động lại server",
            );
        }
        return body;
    }

    async function loadList() {
        const r = await request(API.list);
        return r.matrices || [];
    }
    async function loadDetail(id) {
        return request(API.detail(id));
    }

    /* ---------------- Thông báo ---------------- */
    let messageTimer = null;
    function showMessage(text, type = "success") {
        el.pageMessage.className = `alert alert-${type}`;
        el.pageMessage.textContent = text;
        clearTimeout(messageTimer);
        messageTimer = setTimeout(
            () => el.pageMessage.classList.add("d-none"),
            5000,
        );
    }

    /* ---------------- Danh sách ---------------- */
    function levelTotalsOf(bp) {
        const totals = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        if (Array.isArray(bp.cells)) {
            bp.cells.forEach((c) => {
                if (totals[c.difficulty] !== undefined)
                    totals[c.difficulty] += toInt(c.requiredCount);
            });
        } else if (bp.levelTotals) {
            Object.assign(totals, bp.levelTotals);
        }
        return totals;
    }

    function renderStats() {
        el.tabCountKhoa.textContent = state.blueprints.length;
        el.tabCountMine.textContent = state.mine.length;
        // Báo số ma trận mới ngay trên tab để giảng viên thấy dù đang ở tab khác
        const fresh = state.blueprints.filter(isNew).length;
        let badge = el.tabs.querySelector('[data-tab="KHOA"] .mx-tab-new');
        if (fresh && !badge) {
            badge = document.createElement("span");
            badge.className = "mx-tab-new";
            el.tabs.querySelector('[data-tab="KHOA"]').appendChild(badge);
        }
        if (badge) {
            badge.textContent = `${fresh} mới`;
            badge.hidden = !fresh;
        }
        if (isMine()) {
            const list = state.mine;
            el.statTotal.textContent = list.length;
            el.statReadyLabel.textContent = "Đã dùng sinh đề";
            el.statReady.textContent = list.filter((m) => Number(m.examCount) > 0).length;
            el.statDraftLabel.textContent = "Đề đã sinh";
            el.statDraft.textContent = list.reduce((sum, m) => sum + (Number(m.examCount) || 0), 0);
            el.statDraftNote.textContent = "Từ ma trận của bạn";
            el.statCourses.textContent = new Set(list.map((m) => String(m.courseId))).size;
            return;
        }
        el.statReadyLabel.textContent = "Đang áp dụng";
        el.statDraftLabel.textContent = "Đã lưu trữ";
        el.statDraftNote.textContent = "Chỉ xem lại đề cũ";
        const list = state.blueprints;
        el.statTotal.textContent = list.length;
        el.statReady.textContent = list.filter(
            (b) => b.status === "DANG_SU_DUNG",
        ).length;
        el.statDraft.textContent = list.filter(
            (b) => b.status === "DA_LUU_TRU",
        ).length;
        el.statCourses.textContent = new Set(
            list.map((b) => String(b.courseId)),
        ).size;
    }

    function renderList() {
        const kw = el.keyword.value.trim().toLowerCase();
        const courseId = el.courseFilter.value;
        const status = isMine() ? "" : el.statusFilter.value;
        const all = currentList();

        const rows = newestFirst(all).filter((b) => {
            if (courseId && String(b.courseId) !== courseId) return false;
            if (status && b.status !== status) return false;
            if (!kw) return true;
            return [b.name, b.courseCode, b.courseName].some((t) =>
                String(t ?? "")
                    .toLowerCase()
                    .includes(kw),
            );
        });

        el.resultCount.textContent = `${rows.length} ma trận`;
        el.tableSummary.textContent = rows.length
            ? `Hiển thị ${rows.length} / ${all.length} ma trận`
            : "Không có ma trận phù hợp";

        if (!rows.length) {
            el.tableBody.innerHTML = `<tr><td colspan="7" class="table-placeholder">${
                all.length
                    ? "Không tìm thấy ma trận phù hợp với bộ lọc."
                    : isMine()
                      ? "Bạn chưa lập ma trận giữa kỳ nào. Bấm <b>Thiết lập ma trận mới</b> để tích chương và nhập số câu."
                      : "Chưa có ma trận nào cho các học phần bạn được phân công giảng dạy. Ma trận do quản trị viên import."
            }</td></tr>`;
            return;
        }
        if (isMine()) {
            el.tableBody.innerHTML = rows.map(mineRow).join("");
            return;
        }

        el.tableBody.innerHTML = rows
            .map((b) => {
                const st = STATUS[b.status] || STATUS.NHAP;
                const lv = levelTotalsOf(b);
                const allocated = lv.DE + lv.TRUNG_BINH + lv.KHO;
                const chips = LEVELS.map(
                    (l) =>
                        `<span class="mx-chip lv-${l.key}">${esc(l.label)} ${lv[l.key]}</span>`,
                ).join("");
                return `<tr ${rowAttrs(b)}>
                    <td><span class="mx-name">${esc(b.name)}</span>${newTag(b)}<span class="mx-sub">${esc(
                        "4 loại hình trắc nghiệm",
                    )}</span></td>
                    <td><span class="mx-code">${esc(b.courseCode)}</span><span class="mx-sub">${esc(b.courseName)}</span></td>
                    <td><strong>${esc(b.totalQuestions || allocated)}</strong> câu</td>
                    <td>${esc(b.durationMinutes)} phút</td>
                    <td><span class="mx-dist">${chips}</span></td>
                    <td><span class="mx-badge ${st.cls}">${st.label}</span></td>
                    <td class="text-end text-nowrap">
                        <button type="button" class="mx-icon-btn" data-action="view" data-id="${esc(b.id)}" title="Xem chi tiết" aria-label="Xem chi tiết ma trận ${esc(b.name)}"><i class="bi bi-eye"></i></button>
                        <a class="mx-icon-btn is-go" href="${esc(API.exportFile(b.id))}" title="Tải file ma trận" aria-label="Tải file ma trận ${esc(b.name)}"><i class="bi bi-file-earmark-excel"></i></a>

                    </td>
                </tr>`;
            })
            .join("");
    }

    function mineRow(m) {
        const lv = levelTotalsOf(m);
        const chips = LEVELS.map((l) => `<span class="mx-chip lv-${l.key}">${esc(l.label)} ${lv[l.key]}</span>`).join("");
        const chapters = new Set((m.cells || []).map((c) => c.groupCode || c.chapterCode)).size;
        const used = Number(m.examCount) || 0;
        return `<tr ${rowAttrs(m)}>
            <td><span class="mx-name">${esc(m.name)}</span>${newTag(m)}<span class="mx-sub">Giữa kỳ · ${chapters} chương</span></td>
            <td><span class="mx-code">${esc(m.courseCode)}</span><span class="mx-sub">${esc(m.courseName)}</span></td>
            <td><strong>${esc(m.totalQuestions)}</strong> câu</td>
            <td>${esc(m.durationMinutes)} phút</td>
            <td><span class="mx-dist">${chips}</span></td>
            <td>${used ? `<span class="mx-badge st-ready">Đã sinh ${used} đề</span>` : '<span class="mx-used">Chưa sinh đề</span>'}</td>
            <td class="text-end text-nowrap">
                <button type="button" class="mx-icon-btn" data-action="mine-view" data-id="${esc(m.id)}" title="Xem chi tiết" aria-label="Xem ma trận ${esc(m.name)}"><i class="bi bi-eye"></i></button>
                <button type="button" class="mx-icon-btn" data-action="mine-edit" data-id="${esc(m.id)}" title="Sửa" aria-label="Sửa ma trận ${esc(m.name)}"><i class="bi bi-pencil"></i></button>
                <a class="mx-icon-btn is-go" href="${esc(API.generate(m.id))}" title="Sinh đề" aria-label="Sinh đề từ ma trận ${esc(m.name)}"><i class="bi bi-magic"></i></a>
                <button type="button" class="mx-icon-btn is-danger" data-action="mine-delete" data-id="${esc(m.id)}" title="Xoá" aria-label="Xoá ma trận ${esc(m.name)}"><i class="bi bi-trash"></i></button>
            </td>
        </tr>`;
    }

    /* Chi tiết ma trận giữa kỳ: bảng chương × mức độ */
    function openMineDetail(id) {
        const m = state.mine.find((x) => String(x.id) === String(id));
        if (!m) return;
        const rows = new Map();
        (m.cells || []).forEach((c) => {
            const key = c.groupCode || c.chapterCode;
            if (!rows.has(key)) rows.set(key, { code: key, name: c.chapterName || c.outcomeContent || "", DE: 0, TRUNG_BINH: 0, KHO: 0 });
            const row = rows.get(key);
            if (row[c.difficulty] !== undefined) row[c.difficulty] += toInt(c.requiredCount);
        });
        const list = [...rows.values()].sort((a, b) => String(a.code).localeCompare(String(b.code), "vi", { numeric: true }));
        const cols = levelTotalsOf(m);
        const grand = cols.DE + cols.TRUNG_BINH + cols.KHO;
        el.detailTitle.textContent = m.name;
        el.detailSub.textContent = `${m.courseCode} – ${m.courseName} · Thi giữa kỳ`;
        el.detailExport.classList.add("d-none");
        el.detailGenerate.classList.remove("d-none");
        el.detailGenerate.href = API.generate(m.id);
        el.detailGenerate.innerHTML = '<i class="bi bi-magic"></i> Sinh đề từ ma trận này';
        el.detailBody.innerHTML = `
            <div class="mx-facts">
                <div><span>Loại kỳ thi</span><strong>Giữa kỳ</strong></div>
                <div><span>Số câu</span><strong>${esc(m.totalQuestions)}</strong></div>
                <div><span>Thời gian</span><strong>${esc(m.durationMinutes)} phút</strong></div>
                <div><span>Dễ · TB · Khó</span><strong>${cols.DE} · ${cols.TRUNG_BINH} · ${cols.KHO}</strong></div>
                <div><span>Đề đã sinh</span><strong>${esc(Number(m.examCount) || 0)}</strong></div>
            </div>
            <h6 class="mx-dhead">Bảng ma trận</h6>
            <div class="mx-grid-wrap">
                <table class="mx-table">
                    <thead><tr><th scope="col">Chương</th>${LEVELS.map((l) => `<th scope="col" class="lv-${l.key}">${esc(l.label)}</th>`).join("")}<th scope="col" class="col-total">Tổng hàng</th></tr></thead>
                    <tbody>${list
                        .map(
                            (row) => `<tr><th scope="row"><div class="mx-row-title"><span class="mx-code">${esc(row.code)}</span>${esc(row.name)}</div></th>${LEVELS.map(
                                (l) => `<td class="${row[l.key] ? "is-ok" : ""}"><div class="mx-cell"><span class="mx-need">${row[l.key] || "–"}</span></div></td>`,
                            ).join("")}<td class="row-total">${row.DE + row.TRUNG_BINH + row.KHO}</td></tr>`,
                        )
                        .join("")}</tbody>
                    <tfoot><tr><th scope="row">Tổng cột</th>${LEVELS.map((l) => `<td>${cols[l.key]}</td>`).join("")}<td class="grand">${grand}</td></tr></tfoot>
                </table>
            </div>`;
        el.detailModal.show();
    }

    /* Thiết lập / sửa ma trận giữa kỳ (cùng API với trang Sinh đề) */
    async function openMineBuilder(id) {
        const m = id ? state.mine.find((x) => String(x.id) === String(id)) : null;
        state.editing = m;
        el.mineError.classList.add("d-none");
        el.mineTitle.textContent = m ? "Sửa ma trận giữa kỳ" : "Thiết lập ma trận mới";
        el.mineCourse.innerHTML = state.mineCourses.length
            ? state.mineCourses.map((c) => `<option value="${esc(c.id)}">${esc(c.code)} – ${esc(c.name)}</option>`).join("")
            : '<option value="">Chưa được phân công học phần nào</option>';
        const filterCourse = el.courseFilter.value;
        el.mineCourse.value = m ? String(m.courseId) : filterCourse && state.mineCourses.some((c) => String(c.id) === filterCourse) ? filterCourse : el.mineCourse.value;
        el.mineCourse.disabled = Boolean(m);
        el.mineMinutes.value = m ? m.durationMinutes : 45;
        el.mineName.value = m ? m.name : "";
        el.mineModal.show();
        await loadMineChapters(m);
    }

    async function loadMineChapters(m) {
        const courseId = el.mineCourse.value;
        if (!m) {
            const c = state.mineCourses.find((x) => String(x.id) === String(courseId));
            if (!el.mineName.value || el.mineName.dataset.auto === el.mineName.value) {
                el.mineName.value = c ? `Giữa kỳ ${c.name}` : "";
                el.mineName.dataset.auto = el.mineName.value;
            }
        }
        if (!courseId) {
            el.mineRows.innerHTML = '<tr><td colspan="6" class="text-center text-secondary py-4">Chưa có học phần.</td></tr>';
            updateMineTotals();
            return;
        }
        el.mineRows.innerHTML = '<tr><td colspan="6" class="text-center text-secondary py-4">Đang tải chương...</td></tr>';
        try {
            const [ch, detail] = await Promise.all([
                request(API.mineChapters(courseId)),
                m ? request(API.mine(m.id)) : Promise.resolve(null),
            ]);
            const counts = new Map();
            (detail?.matrix?.cells || []).forEach((c) => counts.set(`${c.chapterId}|${c.difficulty}`, Number(c.count)));
            const chapters = ch.chapters || [];
            el.mineRows.innerHTML = chapters.length
                ? chapters
                      .map((c) => {
                          const on = LEVELS.some((l) => counts.get(`${c.id}|${l.key}`) > 0);
                          return `<tr data-chapter="${esc(c.id)}" class="${on ? "" : "is-off"}">
                            <td><input class="form-check-input" type="checkbox" id="mineCh${esc(c.id)}" ${on ? "checked" : ""} aria-label="Chọn chương ${esc(c.code)}" /></td>
                            <td><label for="mineCh${esc(c.id)}"><span class="mx-code">${esc(c.code)}</span> ${esc(c.name)}</label>${c.outcomes ? `<small>CĐR ${esc(c.outcomes)}</small>` : ""}</td>
                            ${LEVELS.map(
                                (l) => `<td class="num"><input class="form-control form-control-sm" type="number" min="0" max="200" step="1" data-level="${l.key}"
                                    value="${counts.get(`${c.id}|${l.key}`) || 0}" ${on ? "" : "disabled"} aria-label="${esc(l.label)} – ${esc(c.code)}" /></td>`,
                            ).join("")}
                            <td class="num"><strong data-row-total>0</strong></td>
                        </tr>`;
                      })
                      .join("")
                : '<tr><td colspan="6" class="text-center text-secondary py-4">Học phần chưa có chương đang hoạt động.</td></tr>';
        } catch (err) {
            el.mineRows.innerHTML = `<tr><td colspan="6" class="text-center text-danger py-4">${esc(err.message)}</td></tr>`;
        }
        updateMineTotals();
    }

    function mineCells() {
        const cells = [];
        el.mineRows.querySelectorAll("tr[data-chapter]").forEach((tr) => {
            if (!tr.querySelector("input[type=checkbox]").checked) return;
            tr.querySelectorAll("input[data-level]").forEach((i) => {
                const count = Math.max(0, Math.round(Number(i.value) || 0));
                if (count) cells.push({ chapterId: Number(tr.dataset.chapter), difficulty: i.dataset.level, count });
            });
        });
        return cells;
    }

    function updateMineTotals() {
        const sum = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        const rows = [...el.mineRows.querySelectorAll("tr[data-chapter]")];
        let checked = 0;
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
        LEVELS.forEach((l) => (el[`mineSum${l.key}`].textContent = sum[l.key]));
        const total = sum.DE + sum.TRUNG_BINH + sum.KHO;
        el.mineSum.textContent = total;
        el.mineAll.checked = rows.length > 0 && checked === rows.length;
        el.mineAll.indeterminate = checked > 0 && checked < rows.length;
        el.mineSave.disabled = !total;
    }

    async function saveMine() {
        const m = state.editing;
        const body = {
            courseId: Number(el.mineCourse.value),
            name: el.mineName.value.replace(/\s+/g, " ").trim(),
            durationMinutes: Math.round(Number(el.mineMinutes.value)),
            cells: mineCells(),
        };
        const errors = [];
        if (!body.courseId) errors.push("Hãy chọn học phần.");
        if (!body.name) errors.push("Hãy đặt tên cho ma trận.");
        if (!body.cells.length) errors.push("Hãy tích ít nhất một chương và nhập số câu.");
        if (errors.length) {
            el.mineError.innerHTML = errors.map(esc).join("<br>");
            el.mineError.classList.remove("d-none");
            return;
        }
        el.mineSave.disabled = true;
        try {
            const r = await request(API.mine(m ? m.id : null), { method: m ? "PUT" : "POST", body: JSON.stringify(body) });
            el.mineModal.hide();
            justId = r.id ?? null;
            el.courseFilter.value = "";
            el.keyword.value = "";
            await refresh();
            document.querySelector(`#matrixTableBody tr[data-row="${justId}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
            justId = null;
            showMessage(r.message || "Đã lưu ma trận.");
        } catch (err) {
            el.mineError.innerHTML = esc(err.message) + (err.details?.length ? `<ul class="mb-0">${err.details.map((d) => `<li>${esc(d)}</li>`).join("")}</ul>` : "");
            el.mineError.classList.remove("d-none");
        } finally {
            updateMineTotals();
        }
    }

    async function deleteMine(id) {
        const m = state.mine.find((x) => String(x.id) === String(id));
        if (!m || !await QMDialog.confirm(`Xoá ma trận "${m.name}"?`)) return;
        try {
            const r = await request(API.mine(m.id), { method: "DELETE" });
            await refresh();
            showMessage(r.message || "Đã xoá ma trận.");
        } catch (err) {
            showMessage(err.message, "danger");
        }
    }

    function setTab(tab) {
        state.tab = tab === "MINE" ? "MINE" : "KHOA";
        document.querySelectorAll("#matrixTabs [data-tab]").forEach((b) => {
            const on = b.dataset.tab === state.tab;
            b.classList.toggle("is-active", on);
            b.setAttribute("aria-selected", String(on));
        });
        el.listTitle.textContent = isMine() ? "Ma trận giữa kỳ của tôi" : "Ma trận thi kết thúc học phần";
        el.mineNew.classList.toggle("d-none", !isMine());
        el.statusFilter.classList.toggle("d-none", isMine());
        const url = new URL(location.href);
        if (isMine()) url.searchParams.set("tab", "mine");
        else url.searchParams.delete("tab");
        history.replaceState(null, "", url);
        renderStats();
        renderList();
    }

    function fillCourseSelects() {
        const options = state.courses
            .map(
                (c) =>
                    `<option value="${esc(c.id)}">${esc(c.code)} – ${esc(c.name)}</option>`,
            )
            .join("");
        el.courseFilter.innerHTML = `<option value="">Tất cả học phần</option>${options}`;
    }

    async function refresh() {
        const [faculty, mine] = await Promise.allSettled([loadList(), request(API.mineList)]);
        if (faculty.status === "fulfilled") {
            state.blueprints = Array.isArray(faculty.value) ? faculty.value : [];
        } else {
            showMessage(`Không tải được danh sách ma trận: ${faculty.reason.message}`, "danger");
            state.blueprints = [];
        }
        state.mine =
            mine.status === "fulfilled"
                ? (mine.value.matrices || []).filter((m) => m.kind === "GIUA_KY")
                : [];
        renderStats();
        renderList();
    }

    /* ---------------- Xem chi tiết ---------------- */
    const EXAM_STATUS = {
        NHAP: "Bản nháp",
        DA_SINH: "Đã sinh",
        DA_DUYET: "Đã duyệt",
        DA_LUU_TRU: "Đã lưu trữ",
    };

    /* Hiển thị phương án và đáp án của một câu hỏi theo dạng */
    function renderAnswer(q) {
        const options =
            q.options && typeof q.options === "object" ? q.options : {};
        const answer = q.answer && typeof q.answer === "object" ? q.answer : {};
        const line = (text, correct) =>
            `<li class="${correct ? "is-correct" : ""}">${text}${correct ? ' <i class="bi bi-check-circle-fill" aria-label="Đáp án đúng"></i>' : ""}</li>`;

        if (q.type === "DUNG_SAI") {
            const keys = Object.keys(options);
            if (!keys.length) return "";
            return `<ul class="mx-opts">${keys
                .map(
                    (k) =>
                        `<li>${esc(options[k])} <strong>${answer[k] === true ? "Đúng" : "Sai"}</strong></li>`,
                )
                .join("")}</ul>`;
        }
        if (q.type === "GHEP_HOP") {
            const left = options.cot_trai || {};
            const right = options.cot_phai || {};
            const keys = Object.keys(left);
            if (!keys.length) return "";
            return `<ul class="mx-opts">${keys
                .map(
                    (k) =>
                        `<li>${esc(left[k])} ↔ <strong>${esc(right[answer[k]] ?? "")}</strong></li>`,
                )
                .join("")}</ul>`;
        }
        if (q.type === "DIEN_KHUYET") {
            const list = Array.isArray(answer.dap_an) ? answer.dap_an : [];
            if (!list.length) return "";
            return `<ul class="mx-opts"><li class="is-correct">Đáp án: ${list.map((a) => esc(a)).join(" · ")}</li></ul>`;
        }
        // NHIEU_LUA_CHON
        const keys = Object.keys(options);
        if (!keys.length) return "";
        return `<ul class="mx-opts">${keys
            .map((k) =>
                line(
                    `<b>${esc(k)}.</b> ${esc(options[k])}`,
                    answer.dap_an === k,
                ),
            )
            .join("")}</ul>`;
    }

    function renderDetail(d) {
        const bp = d.matrix;
        const rows = d.rows || [];
        const questions = d.questions || [];
        const exams = d.exams || [];
        const st = STATUS[bp.status] || STATUS.NHAP;
        const rowOf = (linkId) =>
            rows.find((r) => String(r.linkId) === String(linkId));
        const need = new Map();
        (bp.cells || []).forEach((c) =>
            need.set(cellKey(c.linkId, c.difficulty), toInt(c.requiredCount)),
        );

        // Các dòng hiển thị: mọi liên kết của học phần + liên kết cũ chỉ còn trong ma trận
        const shown = rows.slice();
        (bp.cells || []).forEach((c) => {
            if (!shown.some((r) => String(r.linkId) === String(c.linkId))) {
                shown.push({
                    linkId: c.linkId,
                    chapterCode: "—",
                    chapterName: `Liên kết #${c.linkId}`,
                    outcomeCode: "",
                    outcomeContent:
                        "Chương hoặc chuẩn đầu ra đã ngừng hoạt động",
                    available: { DE: 0, TRUNG_BINH: 0, KHO: 0 },
                });
            }
        });

        const cols = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        let lackCount = 0;
        const body = shown
            .map((r) => {
                let sum = 0;
                const tds = LEVELS.map((l) => {
                    const n = need.get(cellKey(r.linkId, l.key)) || 0;
                    const have = toInt(r.available[l.key]);
                    sum += n;
                    cols[l.key] += n;
                    if (n > have) lackCount += 1;
                    const cls = n > have ? "is-lack" : n > 0 ? "is-ok" : "";
                    return `<td class="${cls}"><div class="mx-cell"><span class="mx-need">${n || "–"}</span><span class="mx-avail">${
                        n > have
                            ? `Thiếu ${n - have} · có ${have}`
                            : `Có ${have} câu`
                    }</span></div></td>`;
                }).join("");
                return `<tr><th scope="row">
                        <div class="mx-row-title"><span class="mx-code">${esc(r.chapterCode)}</span>${esc(r.chapterName)}</div>
                        <div class="mx-row-sub">${r.outcomeCode ? `<b>${esc(r.outcomeCode)}</b> · ` : ""}${esc(r.outcomeContent)}</div>
                    </th>${tds}<td class="row-total">${sum}</td></tr>`;
            })
            .join("");
        const grand = cols.DE + cols.TRUNG_BINH + cols.KHO;

        const cellBlocks = shown
            .flatMap((r) =>
                LEVELS.map((l) => {
                    const n = need.get(cellKey(r.linkId, l.key)) || 0;
                    if (!n) return "";
                    const list = questions.filter(
                        (q) =>
                            String(q.linkId) === String(r.linkId) &&
                            q.difficulty === l.key,
                    );
                    const have = list.length;
                    const items = list.length
                        ? `<ol class="mx-qlist">${list
                              .map(
                                  (
                                      q,
                                  ) => `<li><span class="mx-code">${esc(q.code)}</span>
                                    <span class="mx-qtext">${esc(q.content)}</span>
                                    <span class="mx-qused">Đã dùng ${toInt(q.usageCount)} lần</span></li>`,
                              )
                              .join("")}</ol>`
                        : '<div class="mx-qempty">Không có câu hỏi đang hoạt động nào khớp với ô này. Liên hệ quản trị viên để import thêm câu hỏi.</div>';
                    return `<details class="mx-dcell ${n > have ? "is-lack" : ""}">
                        <summary>
                            <span class="mx-code">${esc(r.chapterCode)}</span>
                            <span class="mx-dname">${esc(r.chapterName)}${r.outcomeCode ? ` · ${esc(r.outcomeCode)}` : ""}</span>
                            <span class="mx-chip lv-${l.key}">${esc(l.label)}</span>
                            <span class="mx-dcount">Cần ${n} · có ${have}${n > have ? ` · thiếu ${n - have}` : ""}</span>
                        </summary>
                        ${items}
                    </details>`;
                }),
            )
            .join("");

        const examHtml = exams.length
            ? exams
                  .map((e) => {
                      const list = e.questions || [];
                      const items = list.length
                          ? `<ol class="mx-qlist mx-exam-list">${list
                                .map(
                                    (q) => `<li>
                                        <div><span class="mx-code">${esc(q.code)}</span>
                                            <span class="mx-chip lv-${esc(q.difficulty)}">${esc((LEVELS.find((l) => l.key === q.difficulty) || {}).label || q.difficulty)}</span>
                                            <span class="mx-qtext">${esc(q.content)}</span></div>
                                        ${renderAnswer(q)}
                                    </li>`,
                                )
                                .join("")}</ol>`
                          : '<div class="mx-qempty">Đề này chưa có câu hỏi nào.</div>';
                      return `<details class="mx-dcell">
                          <summary>
                              <span class="mx-chip mx-exam">${esc(e.versionCode)}</span>
                              <span class="mx-dname">${esc(EXAM_STATUS[e.status] || e.status)}</span>
                              <span class="mx-dcount">${list.length} câu</span>
                          </summary>
                          ${items}
                      </details>`;
                  })
                  .join("")
            : '<div class="mx-qempty">Chưa có đề nào được sinh từ ma trận này.</div>';

        el.detailTitle.textContent = bp.name;
        el.detailSub.textContent = `${bp.courseCode} – ${bp.courseName}`;
        el.detailBody.innerHTML = `
            <div class="mx-facts">
                <div><span>Loại hình</span><strong>Cả 4 loại (I–IV)</strong></div>
                <div><span>Số câu</span><strong>${esc(bp.totalQuestions || grand)}</strong></div>
                <div><span>Thời gian</span><strong>${esc(bp.durationMinutes)} phút</strong></div>
                <div><span>Dễ · TB · Khó</span><strong>${cols.DE} · ${cols.TRUNG_BINH} · ${cols.KHO}</strong></div>
                <div><span>Trạng thái</span><strong><span class="mx-badge ${st.cls}">${st.label}</span></strong></div>
            </div>
            ${
                grand !== toInt(bp.totalQuestions) || lackCount
                    ? `<div class="mx-check is-bad mt-0 mb-3"><strong><i class="bi bi-exclamation-triangle-fill me-1"></i> Chưa sinh đề được từ ma trận này:</strong> ${[
                          grand !== toInt(bp.totalQuestions)
                              ? `tổng các ô (${grand}) khác tổng số câu của đề (${esc(bp.totalQuestions)})`
                              : "",
                          lackCount
                              ? `${lackCount} ô ngân hàng không đủ câu`
                              : "",
                      ]
                          .filter(Boolean)
                          .join("; ")}.</div>`
                    : ""
            }
            <h6 class="mx-dhead">Bảng ma trận</h6>
            <div class="mx-grid-wrap mb-4">
                <table class="mx-table">
                    <thead><tr><th scope="col">Chương / Chuẩn đầu ra</th>${LEVELS.map(
                        (l) =>
                            `<th scope="col" class="lv-${l.key}">${esc(l.label)}</th>`,
                    ).join(
                        "",
                    )}<th scope="col" class="col-total">Tổng hàng</th></tr></thead>
                    <tbody>${body || '<tr><td colspan="5" class="mx-empty">Học phần chưa có liên kết chương – chuẩn đầu ra.</td></tr>'}</tbody>
                    <tfoot><tr><th scope="row">Tổng cột</th>${LEVELS.map((l) => `<td>${cols[l.key]}</td>`).join("")}<td class="grand">${grand}</td></tr></tfoot>
                </table>
            </div>
            <h6 class="mx-dhead">Câu hỏi trong ngân hàng khớp với từng ô</h6>
            <p class="text-secondary small mb-2">Chỉ tính câu đang hoạt động, đúng dạng câu hỏi của ma trận. Bấm vào từng ô để xem danh sách.</p>
            ${cellBlocks || '<div class="mx-qempty">Ma trận chưa có ô nào được nhập số câu.</div>'}
            <h6 class="mx-dhead mt-4">Đề thi đã sinh từ ma trận</h6>
            <div>${examHtml}</div>`;
    }

    async function openDetail(id) {
        const bp = state.blueprints.find((b) => String(b.id) === String(id));
        el.detailExport.href = API.exportFile(id);
        el.detailExport.classList.remove("d-none");
        el.detailGenerate.href = API.generate(id);
        el.detailGenerate.innerHTML = '<i class="bi bi-magic"></i> Sinh đề từ ma trận này';
        el.detailGenerate.classList.toggle(
            "d-none",
            !bp || bp.status !== "DANG_SU_DUNG",
        );
        el.detailTitle.textContent = "Chi tiết ma trận";
        el.detailSub.textContent = "";
        el.detailBody.innerHTML =
            '<div class="mx-empty"><div class="spinner-border spinner-border-sm me-2" aria-hidden="true"></div>Đang tải chi tiết...</div>';
        el.detailModal.show();
        try {
            renderDetail(await loadDetail(id));
        } catch (err) {
            el.detailBody.innerHTML = `<div class="mx-check is-bad mt-0">Không tải được chi tiết ma trận: ${esc(err.message)}</div>`;
        }
    }

    function bindEvents() {
        el.refreshBtn.addEventListener("click", refresh);
        el.keyword.addEventListener("input", renderList);
        el.courseFilter.addEventListener("change", renderList);
        el.statusFilter.addEventListener("change", renderList);

        el.tableBody.addEventListener("click", (e) => {
            const btn = e.target.closest("button[data-action]");
            if (!btn) return;
            const { action, id } = btn.dataset;
            if (action === "view") openDetail(id);
            else if (action === "mine-view") openMineDetail(id);
            else if (action === "mine-edit") openMineBuilder(id);
            else if (action === "mine-delete") deleteMine(id);
        });
        el.tabs.addEventListener("click", (e) => {
            const b = e.target.closest("[data-tab]");
            if (b && b.dataset.tab !== state.tab) setTab(b.dataset.tab);
        });
        el.mineNew.addEventListener("click", () => openMineBuilder(null));
        el.mineCourse.addEventListener("change", () => loadMineChapters(null));
        el.mineRows.addEventListener("input", updateMineTotals);
        el.mineRows.addEventListener("change", updateMineTotals);
        el.mineAll.addEventListener("change", () => {
            el.mineRows.querySelectorAll("tr[data-chapter] input[type=checkbox]").forEach((c) => (c.checked = el.mineAll.checked));
            updateMineTotals();
        });
        el.mineSave.addEventListener("click", saveMine);
    }

    /* ---------------- Khởi động ---------------- */
    async function init() {
        Object.assign(el, {
            pageMessage: $("pageMessage"),
            demoBanner: $("demoBanner"),
            demoReason: $("demoReason"),
            statTotal: $("statTotal"),
            statReady: $("statReady"),
            statDraft: $("statDraft"),
            statCourses: $("statCourses"),
            refreshBtn: $("refreshMatrix"),
            keyword: $("matrixKeyword"),
            courseFilter: $("matrixCourseFilter"),
            statusFilter: $("matrixStatusFilter"),
            tableBody: $("matrixTableBody"),
            resultCount: $("matrixResultCount"),
            tableSummary: $("matrixTableSummary"),
            detailExport: $("detailExport"),
            detailGenerate: $("detailGenerate"),
            detailTitle: $("detailTitle"),
            detailSub: $("detailSub"),
            detailBody: $("detailBody"),
            tabs: $("matrixTabs"),
            tabCountKhoa: $("tabCountKhoa"),
            tabCountMine: $("tabCountMine"),
            listTitle: $("listTitle"),
            mineNew: $("mineNew"),
            statReadyLabel: $("statReadyLabel"),
            statDraftLabel: $("statDraftLabel"),
            statDraftNote: $("statDraftNote"),
            mineTitle: $("mineTitle"),
            mineCourse: $("mineCourse"),
            mineName: $("mineName"),
            mineMinutes: $("mineMinutes"),
            mineRows: $("mineRows"),
            mineAll: $("mineAll"),
            mineError: $("mineError"),
            mineSave: $("mineSave"),
            mineSumDE: $("mineSumDE"),
            mineSumTRUNG_BINH: $("mineSumTRUNG_BINH"),
            mineSumKHO: $("mineSumKHO"),
            mineSum: $("mineSum"),
        });

        // matrande.html và matrande.js phải cùng phiên bản: thiếu phần tử nào thì báo rõ
        const missing = Object.keys(el).filter((k) => !el[k]);
        if (missing.length) {
            const text = `matrande.html và matrande.js không cùng phiên bản (thiếu: ${missing.join(", ")}). Hãy thay cả hai file bằng bản mới nhất rồi bấm Ctrl+F5.`;
            console.error("[matran]", text);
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
        el.detailModal = new bootstrap.Modal($("detailModal"));
        el.mineModal = new bootstrap.Modal($("mineModal"));

        // Gắn sự kiện trước khi gọi API để nút bấm luôn hoạt động, kể cả khi máy chủ chậm
        bindEvents();

        try {
            const r = await request(API.courses);
            if (!r || !Array.isArray(r.courses))
                throw new Error("Dữ liệu học phần không đúng định dạng");
            state.courses = r.courses;
        } catch (err) {
            // Không gọi được API: báo lỗi, KHÔNG hiện dữ liệu mẫu để tránh nhầm với dữ liệu thật
            console.warn("[matran] Không gọi được API:", err.message);
            state.courses = [];
            const title = el.demoBanner.querySelector("strong");
            if (title) title.textContent = "Không tải được dữ liệu ma trận.";
            el.demoReason.textContent = `Lý do: ${err.message}. Địa chỉ đã gọi: ${API.courses}`;
            el.demoBanner.classList.remove("d-none");
        }

        fillCourseSelects();
        try {
            const r = await request(API.mineCourses);
            state.mineCourses = r.courses || [];
        } catch {
            state.mineCourses = [];
        }
        await refresh();
        if (new URLSearchParams(location.search).get("tab") === "mine") setTab("MINE");

        // Mở thẳng chi tiết khi có ?id= trên địa chỉ (ví dụ từ trang Sinh đề)
        const openId = new URLSearchParams(location.search).get("id");
        if (openId && state.blueprints.some((b) => String(b.id) === openId))
            openDetail(openId);
    }

    function start() {
        init().catch((err) => {
            console.error("[matran] Lỗi khởi động:", err);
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
