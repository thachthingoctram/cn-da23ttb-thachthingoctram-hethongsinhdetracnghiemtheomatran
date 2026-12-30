/* admin-matrix.js — Trang Ma trận đề (quản trị), API /api/admin/matran
   Quản trị viên import ma trận từ file Word theo mẫu BM04 (.docx / .doc);
   giảng viên chỉ xem và sinh đề từ ma trận đang áp dụng. */
(() => {
    const { esc, request, toast, fmtDateTime } = window.Adm;
    const $ = (id) => document.getElementById(id);
    const importModal = new bootstrap.Modal($("importModal"));
    const detailModal = new bootstrap.Modal($("detailModal"));
    const fmt = (n) => Number(n || 0).toLocaleString("vi-VN");
    const API = "/api/admin/matran";

    const LEVELS = [
        { key: "DE", label: "Dễ" },
        { key: "TRUNG_BINH", label: "TB" },
        { key: "KHO", label: "Khó" },
    ];
    const STATUS = {
        DANG_SU_DUNG: { label: "Đang áp dụng", cls: "st-on" },
        NHAP: { label: "Bản nháp", cls: "warn" },
        DA_LUU_TRU: { label: "Đã lưu trữ", cls: "st-off" },
    };
    const TYPE_LABEL = {
        NHIEU_LUA_CHON: "Nhiều lựa chọn",
        DUNG_SAI: "Đúng / Sai",
        GHEP_HOP: "Ghép hợp",
        DIEN_KHUYET: "Điền khuyết",
    };

    let matrices = [];
    let courses = [];
    let checked = null; // { file, courseId } đã kiểm tra hợp lệ

    const levelTotals = (cells = []) =>
        cells.reduce(
            (t, c) => {
                t[c.difficulty] = (t[c.difficulty] || 0) + Number(c.requiredCount || 0);
                return t;
            },
            { DE: 0, TRUNG_BINH: 0, KHO: 0 },
        );
    const chips = (lv) =>
        LEVELS.map((l) => `<span class="adm-chip lv-${l.key}">${l.label} ${fmt(lv[l.key])}</span>`).join("");

    /* ---------------- Danh sách ---------------- */
    async function loadCourses() {
        const data = await request(`${API}/options/courses`);
        courses = data.courses || [];
        const options = courses
            .map(
                (c) =>
                    `<option value="${c.id}">${esc(c.code)} – ${esc(c.name)}</option>`,
            )
            .join("");
        $("courseFilter").innerHTML = `<option value="">Tất cả học phần</option>${options}`;
        $("iCourse").innerHTML = `<option value="">Chọn học phần</option>${options}`;
    }

    // Ma trận tạo trong 7 ngày gần đây được đánh dấu "Mới"; ma trận vừa import thì nháy sáng
    const NEW_DAYS = 7;
    const isNew = (v) => v && Date.now() - new Date(v).getTime() < NEW_DAYS * 86400000;
    let justId = null;

    async function loadMatrices() {
        try {
            const data = await request(API);
            matrices = data.matrices || [];
            render();
        } catch (err) {
            $("matrixRows").innerHTML = `<tr><td colspan="7" class="adm-empty"><i class="bi bi-exclamation-triangle"></i>${esc(err.message)}</td></tr>`;
        }
    }

    function render() {
        const kw = $("keyword").value.trim().toLowerCase();
        const courseId = $("courseFilter").value;
        const status = $("statusFilter").value;
        const list = matrices.filter((m) => {
            if (courseId && String(m.courseId) !== courseId) return false;
            if (status && m.status !== status) return false;
            if (!kw) return true;
            return [m.name, m.courseCode, m.courseName, m.classCode].some((t) =>
                String(t || "").toLowerCase().includes(kw),
            );
        });

        $("stTotal").textContent = fmt(matrices.length);
        $("stCourses").textContent = `${fmt(new Set(matrices.map((m) => m.courseId)).size)} học phần`;
        $("stActive").textContent = fmt(matrices.filter((m) => m.status === "DANG_SU_DUNG").length);
        $("stDraft").textContent = fmt(matrices.filter((m) => m.status === "NHAP").length);
        $("stArchived").textContent = fmt(matrices.filter((m) => m.status === "DA_LUU_TRU").length);
        $("matrixCount").textContent = `${list.length} ma trận`;
        $("matrixSummary").textContent = `${fmt(matrices.reduce((s, m) => s + m.examCount, 0))} đề thi đã sinh từ các ma trận`;

        if (!list.length) {
            $("matrixRows").innerHTML = `<tr><td colspan="7" class="adm-empty"><i class="bi bi-grid-3x3-gap"></i>${
                matrices.length ? "Không có ma trận khớp bộ lọc." : 'Chưa có ma trận nào. Bấm "Import ma trận" để thêm.'
            }</td></tr>`;
            return;
        }
        $("matrixRows").innerHTML = list
            .map((m) => {
                const st = STATUS[m.status] || STATUS.NHAP;
                const lv = levelTotals(m.cells);
                // Thao tác cố định 4 ô để các dòng thẳng cột; ô không dùng để trống
                const act = (cls, attrs, title, icon) =>
                    `<button class="adm-act ${cls}" type="button" ${attrs} data-id="${m.id}" title="${title}" aria-label="${title}: ${esc(m.name)}"><i class="bi ${icon}"></i></button>`;
                const blank = '<span class="adm-act-blank" aria-hidden="true"></span>';
                let statusBtn = blank;
                if (m.status !== "DANG_SU_DUNG")
                    statusBtn = act("is-apply", 'data-action="status" data-status="DANG_SU_DUNG"', "Áp dụng cho giảng viên", "bi-play-circle");
                else if (!m.examCount)
                    statusBtn = act("is-pause", 'data-action="status" data-status="NHAP"', "Thu hồi về bản nháp", "bi-pause-circle");
                else
                    statusBtn = act("is-stop", 'data-action="status" data-status="DA_LUU_TRU"', "Ngừng dùng (lưu trữ)", "bi-stop-circle");
                const deleteBtn = m.examCount ? blank : act("danger", 'data-action="delete"', "Xoá ma trận", "bi-trash3");
                const actions = [statusBtn, deleteBtn];
                const fresh = isNew(m.createdAt);
                const just = justId != null && String(m.id) === String(justId);
                return `<tr data-row="${m.id}" class="${fresh ? "is-new" : ""}${just ? " is-just" : ""}">
                    <td><strong style="color:var(--ng-ink)">${esc(m.name)}</strong>${fresh ? '<span class="qm-new">Mới</span>' : ""}
                        <span class="adm-sub">${m.classCode ? `${esc(m.classCode)} · ` : ""}import ${esc(fmtDateTime(m.createdAt))}</span></td>
                    <td><span class="adm-mono">${esc(m.courseCode)}</span> ${esc(m.courseName)}</td>
                    <td class="text-end"><strong>${fmt(m.totalQuestions)}</strong> câu<span class="adm-sub">${fmt(m.durationMinutes)} phút</span></td>
                    <td><div class="adm-dist">${chips(lv)}</div></td>
                    <td class="text-end">${fmt(m.examCount)}</td>
                    <td><span class="adm-badge ${st.cls}">${st.label}</span></td>
                    <td><div class="adm-actions">
                        <button class="adm-act" type="button" data-action="view" data-id="${m.id}" title="Xem chi tiết" aria-label="Xem ${esc(m.name)}"><i class="bi bi-eye"></i></button>
                        <a class="adm-act is-excel" href="${API}/${m.id}/export" title="Tải file Excel" aria-label="Tải file Excel ${esc(m.name)}"><i class="bi bi-file-earmark-arrow-down"></i></a>
                        ${actions.join("")}
                    </div></td>
                </tr>`;
            })
            .join("");
    }

    async function changeStatus(m, status) {
        const ask = {
            DANG_SU_DUNG: `Áp dụng ma trận "${m.name}"?`,
            NHAP: `Thu hồi ma trận "${m.name}" về bản nháp?`,
            DA_LUU_TRU: `Ngừng dùng ma trận "${m.name}"?`,
        }[status];
        if (!await QMDialog.confirm(ask)) return;
        try {
            const data = await request(`${API}/${m.id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
            toast(data.message);
            await loadMatrices();
        } catch (err) {
            toast(err.message, "error");
        }
    }

    async function remove(m) {
        if (!await QMDialog.confirm(`Xoá ma trận "${m.name}"?`)) return;
        try {
            const data = await request(`${API}/${m.id}`, { method: "DELETE" });
            toast(data.message);
            await loadMatrices();
        } catch (err) {
            toast(err.message, "error");
        }
    }

    /* ---------------- Chi tiết ---------------- */
    async function openDetail(m) {
        $("detailTitle").textContent = m.name;
        $("detailSub").textContent = `${m.courseCode} – ${m.courseName}`;
        $("detailExport").href = `${API}/${m.id}/export`;
        $("detailBody").innerHTML = '<div class="adm-empty">Đang tải…</div>';
        detailModal.show();
        try {
            const d = await request(`${API}/${m.id}/detail`);
            const bp = d.matrix;
            const rowOf = new Map((d.rows || []).map((r) => [String(r.linkId), r]));
            const order = [];
            const byLink = new Map();
            bp.cells.forEach((c) => {
                const key = String(c.linkId);
                if (!byLink.has(key)) {
                    byLink.set(key, { DE: 0, TRUNG_BINH: 0, KHO: 0 });
                    order.push(key);
                }
                byLink.get(key)[c.difficulty] += Number(c.requiredCount);
            });
            let lack = 0;
            const cols = { DE: 0, TRUNG_BINH: 0, KHO: 0 };
            const body = order
                .map((key) => {
                    const need = byLink.get(key);
                    const r = rowOf.get(key) || {
                        chapterCode: "—",
                        chapterName: "Chương / CĐR đã ngừng hoạt động",
                        outcomeCode: "",
                        outcomeContent: "",
                        available: { DE: 0, TRUNG_BINH: 0, KHO: 0 },
                    };
                    let sum = 0;
                    const tds = LEVELS.map((l) => {
                        const n = need[l.key];
                        const have = Number(r.available[l.key] || 0);
                        sum += n;
                        cols[l.key] += n;
                        const short = n > have;
                        if (short) lack++;
                        return `<td class="num ${short ? "is-lack" : ""}" title="Ngân hàng có ${have} câu">${n || "–"}<span class="adm-sub">có ${have}</span></td>`;
                    }).join("");
                    return `<tr><td><span class="adm-mono">${esc(r.chapterCode)}</span> ${esc(r.chapterName)}</td>
                        <td><span class="adm-mono">${esc(r.outcomeCode)}</span> <span class="adm-sub">${esc(r.outcomeContent)}</span></td>
                        ${tds}<td class="num"><strong>${sum}</strong></td></tr>`;
                })
                .join("");
            const grand = cols.DE + cols.TRUNG_BINH + cols.KHO;
            const st = STATUS[bp.status] || STATUS.NHAP;
            $("detailBody").innerHTML = `
                <div class="adm-facts">
                    <div><span>Trạng thái</span><strong><span class="adm-badge ${st.cls}">${st.label}</span></strong></div>
                    <div><span>Số câu</span><strong>${fmt(bp.totalQuestions || grand)}</strong></div>
                    <div><span>Thời gian</span><strong>${fmt(bp.durationMinutes)} phút</strong></div>
                    <div><span>Loại hình</span><strong>Cả 4 loại (I–IV)</strong></div>
                    <div><span>Ngành / Mã lớp</span><strong>${esc(bp.classCode || "—")}</strong></div>
                    <div><span>Đề đã sinh</span><strong>${fmt((d.exams || []).length)}</strong></div>
                </div>
                ${
                    lack
                        ? `<div class="adm-result-head bad"><i class="bi bi-exclamation-triangle"></i> ${lack} ô ngân hàng chưa đủ câu — cần import thêm câu hỏi ở trang Ngân hàng câu hỏi trước khi sinh đề.</div>`
                        : '<div class="adm-result-head ok"><i class="bi bi-check2-circle"></i> Ngân hàng hiện đủ câu cho mọi ô.</div>'
                }
                <div class="adm-table-wrap"><table class="adm-table adm-mx-table">
                    <thead><tr><th>Chương (chủ đề)</th><th>Chuẩn đầu ra</th>${LEVELS.map((l) => `<th class="num">${l.label}</th>`).join("")}<th class="num">Tổng</th></tr></thead>
                    <tbody>${body || '<tr><td colspan="6" class="adm-empty">Ma trận chưa có ô nào.</td></tr>'}</tbody>
                    <tfoot><tr><th colspan="2">Tổng cộng</th>${LEVELS.map((l) => `<td class="num">${cols[l.key]}</td>`).join("")}<td class="num">${grand}</td></tr></tfoot>
                </table></div>
                <p class="adm-sub mt-2">Số nhỏ dưới mỗi ô là số câu đang hoạt động trong ngân hàng câu hỏi của học phần.</p>`;
        } catch (err) {
            $("detailBody").innerHTML = `<div class="adm-empty"><i class="bi bi-exclamation-triangle"></i>${esc(err.message)}</div>`;
        }
    }

    /* ---------------- Import ---------------- */
    function resetResult() {
        checked = null;
        $("commitBtn").disabled = true;
        $("importResult").classList.add("d-none");
        $("importResult").innerHTML = "";
        $("importError").textContent = "";
    }

    function openImport(courseId = "") {
        $("importForm").reset();
        $("iFileName").textContent = "Chọn hoặc kéo thả file ma trận";
        $("iCourse").value = courseId;
        syncTemplateLink();
        resetResult();
        importModal.show();
    }

    function syncTemplateLink() {
        const id = $("iCourse").value;
        $("iTemplate").href = `${API}/template${id ? `?courseId=${id}` : ""}`;
    }

    async function upload(path, extra = {}) {
        const file = $("iFile").files[0];
        const fd = new FormData();
        fd.append("courseId", $("iCourse").value);
        Object.entries(extra).forEach(([k, v]) => fd.append(k, v));
        fd.append("file", file);
        const res = await fetch(`${API}${path}`, { method: "POST", body: fd, credentials: "same-origin" });
        const data = await res.json().catch(() => ({ success: false, message: `Máy chủ trả về mã lỗi ${res.status}.` }));
        return { ok: res.ok && data.success !== false, data };
    }

    function issueList(items, cls, icon) {
        return items
            .map(
                (e) =>
                    `<li class="${cls}"><i class="bi ${icon}"></i><span class="where">${e.row ? `Dòng ${e.row}` : "Chung"}${
                        e.column ? ` · ${esc(e.column)}` : ""
                    }</span><span>${esc(e.message)}</span></li>`,
            )
            .join("");
    }

    function renderResult(d) {
        const errors = d.errors || [];
        const warnings = d.warnings || [];
        const s = d.summary || {};
        const info = d.info || {};
        const ok = !errors.length;
        const rows = (d.rows || [])
            .map((r) => {
                // Import chỉ kiểm tra đúng mẫu; đủ câu hay không do trang Sinh đề báo
                const tds = LEVELS.map((l) => {
                    const need = Number(r.counts?.[l.key] || 0);
                    return `<td class="num">${need || "–"}</td>`;
                }).join("");
                return `<tr class="${r.valid ? "" : "is-bad"}">
                    <td class="num">${r.rowNo}</td>
                    <td><span class="adm-mono">${esc((r.chapterCodes || []).join(", ") || r.chapterCode || "?")}</span> ${esc(r.chapterName)}</td>
                    <td><span class="adm-mono">${esc(r.outcomeCode)}</span> <span class="adm-sub">${esc(r.outcomeContent)}</span></td>
                    ${tds}<td class="num"><strong>${r.total}</strong></td></tr>`;
            })
            .join("");
        const lv = s.levelSums || { DE: 0, TRUNG_BINH: 0, KHO: 0 };
        $("importResult").innerHTML = `
            <div class="adm-result-head ${ok ? "ok" : "bad"}">
                <i class="bi ${ok ? "bi-check2-circle" : "bi-x-octagon"}"></i>
                ${ok ? "File hợp lệ, có thể lưu." : `File có ${errors.length} lỗi — sửa file rồi kiểm tra lại.`}
                ${warnings.length ? `<span class="adm-badge warn ms-auto">${warnings.length} cảnh báo</span>` : ""}
            </div>
            <div class="adm-facts">
                <div><span>Tên ma trận</span><strong>${esc(info.name || "—")}</strong></div>
                <div><span>Số câu</span><strong>${info.totalQuestions ? fmt(info.totalQuestions) : fmt(s.sum)}</strong></div>
                <div><span>Thời gian</span><strong>${info.durationMinutes ? `${fmt(info.durationMinutes)} phút` : "—"}</strong></div>
                <div><span>Dễ · TB · Khó</span><strong>${fmt(lv.DE)} · ${fmt(lv.TRUNG_BINH)} · ${fmt(lv.KHO)}</strong></div>
            </div>
            ${errors.length || warnings.length ? `<ul class="adm-issues">${issueList(errors, "err", "bi-x-circle-fill")}${issueList(warnings, "warn", "bi-exclamation-triangle-fill")}</ul>` : ""}
            <div class="adm-table-wrap"><table class="adm-table adm-mx-table">
                <thead><tr><th class="num">Dòng</th><th>Chương</th><th>CĐR</th>${LEVELS.map((l) => `<th class="num">${l.label}</th>`).join("")}<th class="num">Tổng</th></tr></thead>
                <tbody>${rows || '<tr><td colspan="7" class="adm-empty">Không đọc được dòng nào.</td></tr>'}</tbody>
            </table></div>`;
        $("importResult").classList.remove("d-none");
    }

    async function check() {
        resetResult();
        if (!$("iCourse").value) return ($("importError").textContent = "Hãy chọn học phần.");
        if (!$("iFile").files[0]) return ($("importError").textContent = "Hãy chọn file ma trận.");
        $("checkBtn").disabled = true;
        try {
            const { ok, data } = await upload("/import/preview");
            if (!ok) {
                $("importError").textContent = data.message || "Không kiểm tra được file.";
                return;
            }
            renderResult(data);
            if (!data.errors.length) {
                checked = { file: $("iFile").files[0], courseId: $("iCourse").value };
                $("commitBtn").disabled = false;
            }
        } catch (err) {
            $("importError").textContent = `Không kết nối được máy chủ: ${err.message}`;
        } finally {
            $("checkBtn").disabled = false;
        }
    }

    async function commit(event) {
        event.preventDefault();
        if (!checked || checked.file !== $("iFile").files[0] || checked.courseId !== $("iCourse").value) {
            $("importError").textContent = "File hoặc học phần đã đổi, hãy bấm Kiểm tra file lại.";
            $("commitBtn").disabled = true;
            return;
        }
        // Mặc định áp dụng ngay; tích "Lưu nháp" thì giảng viên chưa thấy
        const status = $("iDraft").checked ? "NHAP" : "DANG_SU_DUNG";
        $("commitBtn").disabled = true;
        try {
            const { ok, data } = await upload("/import/commit", { status });
            if (!ok) {
                $("importError").textContent = data.message || "Không lưu được ma trận.";
                if (data.errors && data.rows) renderResult(data);
                return;
            }
            allowClose = true;
            importModal.hide();
            toast(data.message);
            justId = data.matrix?.id ?? null;
            // Xoá bộ lọc để chắc chắn thấy ma trận vừa import
            $("keyword").value = "";
            $("courseFilter").value = "";
            $("statusFilter").value = "";
            await loadMatrices();
            document.querySelector(`#matrixRows tr[data-row="${justId}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
            justId = null;
        } catch (err) {
            $("importError").textContent = `Không kết nối được máy chủ: ${err.message}`;
            $("commitBtn").disabled = false;
        }
    }

    /* ---------------- Hỏi lại khi đóng mà chưa lưu ---------------- */
    let allowClose = false;
    function hideAsk() {
        $("closeAsk").classList.add("d-none");
    }
    function showAsk() {
        const canSave = !$("commitBtn").disabled;
        $("closeAskTitle").textContent = canSave ? "Lưu ma trận trước khi đóng?" : "Đóng mà không lưu?";
        $("closeAskText").textContent = canSave
            ? "File đã kiểm tra hợp lệ nhưng chưa được lưu."
            : "File bạn đã chọn chưa được lưu sẽ bị bỏ.";
        $("askSave").classList.toggle("d-none", !canSave);
        $("closeAsk").classList.remove("d-none");
        (canSave ? $("askSave") : $("askStay")).focus();
    }
    $("importModal").addEventListener("hide.bs.modal", (e) => {
        if (allowClose || !$("iFile").files[0]) {
            allowClose = false;
            hideAsk();
            return;
        }
        e.preventDefault();
        showAsk();
    });
    $("askStay").addEventListener("click", hideAsk);
    $("askDiscard").addEventListener("click", () => {
        hideAsk();
        allowClose = true;
        importModal.hide();
    });
    $("askSave").addEventListener("click", () => {
        hideAsk();
        commit({ preventDefault() {} });
    });

    /* ---------------- Sự kiện ---------------- */
    $("importBtn").addEventListener("click", () => openImport($("courseFilter").value));
    $("iCourse").addEventListener("change", () => {
        syncTemplateLink();
        resetResult();
    });
    $("iFile").addEventListener("change", () => {
        const f = $("iFile").files[0];
        $("iFileName").textContent = f ? f.name : "Chọn hoặc kéo thả file ma trận";
        resetResult();
    });
    const drop = $("iDrop");
    ["dragenter", "dragover"].forEach((t) =>
        drop.addEventListener(t, (e) => {
            e.preventDefault();
            drop.classList.add("is-over");
        }),
    );
    ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, () => drop.classList.remove("is-over")));
    drop.addEventListener("drop", (e) => {
        e.preventDefault();
        if (!e.dataTransfer.files.length) return;
        $("iFile").files = e.dataTransfer.files;
        $("iFile").dispatchEvent(new Event("change"));
    });
    $("checkBtn").addEventListener("click", check);
    $("importForm").addEventListener("submit", commit);
    $("courseFilter").addEventListener("change", () => {
        const id = $("courseFilter").value;
        $("templateLink").href = `${API}/template${id ? `?courseId=${id}` : ""}`;
        render();
    });
    $("statusFilter").addEventListener("change", render);
    $("keyword").addEventListener("input", render);
    $("refreshBtn").addEventListener("click", loadMatrices);
    $("matrixRows").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-action]");
        if (!btn) return;
        const m = matrices.find((x) => String(x.id) === btn.dataset.id);
        if (!m) return;
        if (btn.dataset.action === "view") openDetail(m);
        else if (btn.dataset.action === "status") changeStatus(m, btn.dataset.status);
        else if (btn.dataset.action === "delete") remove(m);
    });

    (async () => {
        try {
            await loadCourses();
        } catch (err) {
            toast(`Không tải được danh sách học phần: ${err.message}`, "error");
        }
        const params = new URLSearchParams(location.search);
        if (params.get("courseId")) {
            $("courseFilter").value = params.get("courseId");
            $("courseFilter").dispatchEvent(new Event("change"));
        }
        await loadMatrices();
        const want = params.get("import");
        if (want) openImport(courses.some((c) => String(c.id) === want) ? want : "");
    })();
})();
