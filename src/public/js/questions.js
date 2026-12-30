/* Trang dùng chung cho 2 vai trò:
   - Quản trị viên (/admin/cauhoi.html, data-api="/api/admin/cauhoi", data-can-edit="1"): import, thêm, sửa, ngừng.
   - Giảng viên (/questions.html): chỉ xem và lọc câu hỏi của học phần được phân công. */
const API = document.body.dataset.api || "/api/questions";
const CAN_EDIT = document.body.dataset.canEdit === "1";

const $ = (id) => document.getElementById(id);
const modal = new bootstrap.Modal($("questionModal"));
const importModal = new bootstrap.Modal($("importModal"));

let questions = [];
let courses = [];
let links = [];
const selected = new Set(); // mã câu hỏi đang được chọn (chỉ quản trị)
const COLS = CAN_EDIT ? 10 : 9;

const TYPE_LABELS = {
    NHIEU_LUA_CHON: "Nhiều lựa chọn",
    DUNG_SAI: "Đúng / Sai",
    GHEP_HOP: "Ghép hợp",
    DIEN_KHUYET: "Điền khuyết",
};

const DIFFICULTY_LABELS = {
    DE: "Dễ",
    TRUNG_BINH: "Trung bình",
    KHO: "Khó",
};

const STATUS_LABELS = {
    HOAT_DONG: "Hoạt động",
    NGUNG_HOAT_DONG: "Ngừng hoạt động",
    NHAP: "Bản nháp",
    CHO_DUYET: "Chờ duyệt",
};

const STATUS_CLASSES = {
    HOAT_DONG: "bg-success-subtle text-success",
    NGUNG_HOAT_DONG: "bg-secondary-subtle text-secondary",
    NHAP: "bg-light text-dark",
    CHO_DUYET: "bg-warning-subtle text-warning-emphasis",
};

function escapeHtml(value) {
    return String(value ?? "").replace(
        /[&<>"']/g,
        (char) =>
            ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;",
            })[char],
    );
}

function showMessage(message, type = "success") {
    const element = $("message");
    element.className = `alert alert-${type}`;
    element.textContent = message;
    window.scrollTo({ top: 0, behavior: "smooth" });
}

/* Thông báo import thành công */
function showImportedMessage(message) {
    const element = $("message");
    element.className = "alert alert-success";
    element.innerHTML = `<i class="bi bi-check-circle-fill me-1"></i>${escapeHtml(message)}`;
    window.scrollTo({ top: 0, behavior: "smooth" });
}

function clearMessage() {
    $("message").className = "alert d-none";
    $("message").textContent = "";
}

async function api(url, options = {}) {
    const response = await fetch(url, {
        ...options,
        headers: {
            "Content-Type": "application/json",
            ...(options.headers || {}),
        },
    });

    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.success === false) {
        throw new Error(data.message || `Lỗi HTTP ${response.status}`);
    }

    return data;
}

function makeOption(value, label) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = label;
    return option;
}

function fillCourseSelect(select, includeAll = false) {
    select.replaceChildren();
    select.appendChild(
        makeOption("", includeAll ? "Tất cả học phần" : "Chọn học phần"),
    );
    courses.forEach((course) => {
        select.appendChild(
            makeOption(
                course.ma_hoc_phan,
                `${course.ma_hoc_phan_code} - ${course.ten_hoc_phan}`,
            ),
        );
    });
}

function updateLinkSelect(selectedId = "") {
    const courseId = Number($("questionCourse").value);
    const select = $("questionLink");

    select.replaceChildren(makeOption("", "Chọn chương / chuẩn đầu ra"));

    links
        .filter((link) => Number(link.ma_hoc_phan) === courseId)
        .forEach((link) => {
            const label =
                `${link.ten_chuong} — ${link.ma_chuan_code}: ` +
                link.noi_dung_chuan_dau_ra;
            select.appendChild(makeOption(link.ma_lien_ket, label));
        });

    if (selectedId) {
        select.value = String(selectedId);
    }
}

async function loadOptions() {
    const data = await api(`${API}/options`);

    courses = data.courses || [];
    links = data.links || [];

    fillCourseSelect($("filterCourse"), true);
    fillCourseSelect($("questionCourse"));
    updateLinkSelect();
}

function buildFilterUrl() {
    const params = new URLSearchParams();

    const fields = {
        keyword: $("filterKeyword").value.trim(),
        hoc_phan: $("filterCourse").value,
        dang: $("filterType").value,
        muc_do: $("filterDifficulty").value,
        trang_thai: $("filterStatus").value,
    };

    Object.entries(fields).forEach(([key, value]) => {
        if (value) params.set(key, value);
    });

    const query = params.toString();
    return query ? `${API}?${query}` : API;
}

async function loadQuestions() {
    $("questionTable").innerHTML = `
    <tr>
      <td colspan="${COLS}" class="text-center py-4">Đang tải dữ liệu...</td>
    </tr>
  `;

    try {
        const data = await api(buildFilterUrl());
        questions = data.questions || [];
        const ids = new Set(questions.map((q) => String(q.ma_cau_hoi)));
        [...selected].forEach((id) => { if (!ids.has(id)) selected.delete(id); });
        renderQuestions();
    } catch (error) {
        $("questionTable").innerHTML = `
      <tr>
        <td colspan="${COLS}" class="text-center text-danger py-4">
          ${escapeHtml(error.message)}
        </td>
      </tr>
    `;
        showMessage(error.message, "danger");
    }
}

function renderQuestions() {
    $("totalQuestions").textContent = questions.length;
    $("activeQuestions").textContent = questions.filter(
        (q) => q.trang_thai === "HOAT_DONG",
    ).length;
    $("pendingQuestions").textContent = questions.filter(
        (q) => q.trang_thai === "CHO_DUYET",
    ).length;
    $("resultCount").textContent = `${questions.length} kết quả`;

    if (!questions.length) {
        $("questionTable").innerHTML = `
      <tr>
        <td colspan="${COLS}" class="text-center text-secondary py-5">
          Không tìm thấy câu hỏi phù hợp.
        </td>
      </tr>
    `;
        updateBulkBar();
        return;
    }

    $("questionTable").innerHTML = questions
        .map((q) => {
            const statusClass =
                STATUS_CLASSES[q.trang_thai] || "bg-light text-dark";

            const questionText = String(q.noi_dung_cau_hoi || "");
            const shortText =
                questionText.length > 140
                    ? `${questionText.slice(0, 140)}…`
                    : questionText;

            const linkText = `${q.ten_chuong || ""} / ${q.ma_chuan_code || ""}`;

            const isSel = selected.has(String(q.ma_cau_hoi));
            return `
      <tr class="${isSel ? "qb-selected" : ""}" data-row-id="${q.ma_cau_hoi}">
        ${CAN_EDIT ? `<td class="qb-check"><input type="checkbox" class="form-check-input" data-select="${q.ma_cau_hoi}" ${isSel ? "checked" : ""} aria-label="Chọn câu hỏi"></td>` : ""}
        <td>
          <span class="fw-semibold">${escapeHtml(q.ma_cau_hoi_code)}</span>
        </td>

        <td>
          <div class="question-content" title="${escapeHtml(questionText)}">
            ${escapeHtml(shortText)}
          </div>
        </td>

        <td>
          <div>${escapeHtml(q.ten_hoc_phan)}</div>
          <small class="text-secondary">
            ${escapeHtml(q.ma_hoc_phan_code)}
          </small>
        </td>

        <td>
          <div>${escapeHtml(linkText)}</div>
          <small class="text-secondary">
            ${escapeHtml(q.noi_dung_chuan_dau_ra || "")}
          </small>
        </td>

        <td>${escapeHtml(TYPE_LABELS[q.dang_cau_hoi] || q.dang_cau_hoi)}</td>

        <td>
          <span class="badge bg-info-subtle text-info-emphasis">
            ${escapeHtml(DIFFICULTY_LABELS[q.muc_do_kho] || q.muc_do_kho)}
          </span>
        </td>

        <td class="text-center">${Number(q.so_lan_su_dung) || 0}</td>

        <td>
          <span class="badge ${statusClass}">
            ${escapeHtml(STATUS_LABELS[q.trang_thai] || q.trang_thai)}
          </span>
        </td>

        ${
            CAN_EDIT
                ? `<td>
          <div class="d-flex gap-1">
            <button
              class="btn btn-sm btn-outline-primary"
              data-action="edit"
              data-id="${q.ma_cau_hoi}"
              title="Sửa câu hỏi">
              Sửa
            </button>

            <button
              class="btn btn-sm btn-outline-secondary"
              data-action="status"
              data-id="${q.ma_cau_hoi}"
              data-status="${q.trang_thai}"
              title="Đổi trạng thái">
              ${q.trang_thai === "NGUNG_HOAT_DONG" ? "Kích hoạt" : "Ngừng"}
            </button>
          </div>
        </td>`
                : ""
        }
      </tr>
    `;
        })
        .join("");
    updateBulkBar();
}

/* =========================================
   CHỌN VÀ ĐỔI TRẠNG THÁI HÀNG LOẠT (quản trị)
========================================= */

function updateBulkBar() {
    if (!CAN_EDIT) return;
    const n = selected.size;
    $("bulkBar")?.classList.toggle("is-idle", n === 0);
    $("bulkHint")?.classList.toggle("d-none", n > 0);
    $("bulkPicked")?.classList.toggle("d-none", n === 0);
    $("btnBulkClear")?.classList.toggle("d-none", n === 0);
    ["btnBulkActivate", "btnBulkDeactivate"].forEach((id) => { if ($(id)) $(id).disabled = n === 0; });
    if ($("bulkCount")) $("bulkCount").textContent = n;
    const all = $("chkAll");
    if (all) {
        const shown = questions.length;
        const picked = questions.filter((q) => selected.has(String(q.ma_cau_hoi))).length;
        all.checked = shown > 0 && picked === shown;
        all.indeterminate = picked > 0 && picked < shown;
    }
}

function toggleRow(id, on) {
    id = String(id);
    if (on) selected.add(id); else selected.delete(id);
    document.querySelector(`tr[data-row-id="${CSS.escape(id)}"]`)?.classList.toggle("qb-selected", on);
}

async function bulkStatus(newStatus) {
    const ids = [...selected];
    if (!ids.length) return;
    const picked = questions.filter((q) => selected.has(String(q.ma_cau_hoi)));
    const willChange = picked.filter((q) => q.trang_thai !== newStatus).length;
    const verb = newStatus === "HOAT_DONG" ? "Kích hoạt" : "Ngừng hoạt động";

    if (!willChange) {
        showMessage(`Các câu hỏi đã chọn đều đang ở trạng thái "${STATUS_LABELS[newStatus]}".`, "info");
        return;
    }
    const note = willChange < ids.length ? ` (${ids.length - willChange} câu đã ở trạng thái này sẽ giữ nguyên)` : "";
    if (!await QMDialog.confirm(`${verb} ${willChange} câu hỏi?${note}`)) return;

    try {
        const data = await api(`${API}/bulk-status`, {
            method: "PATCH",
            body: JSON.stringify({ ids: ids.map(Number), trang_thai: newStatus }),
        });
        selected.clear();
        showMessage(data.message || "Đổi trạng thái thành công.");
        await loadQuestions();
    } catch (error) {
        showMessage(error.message, "danger");
    }
}

if (CAN_EDIT) {
    $("chkAll")?.addEventListener("change", (event) => {
        questions.forEach((q) => toggleRow(q.ma_cau_hoi, event.target.checked));
        document.querySelectorAll("#questionTable input[data-select]").forEach((c) => { c.checked = event.target.checked; });
        updateBulkBar();
    });
    $("questionTable").addEventListener("change", (event) => {
        const box = event.target.closest("input[data-select]");
        if (!box) return;
        toggleRow(box.dataset.select, box.checked);
        updateBulkBar();
    });
    $("btnBulkActivate")?.addEventListener("click", () => bulkStatus("HOAT_DONG"));
    $("btnBulkDeactivate")?.addEventListener("click", () => bulkStatus("NGUNG_HOAT_DONG"));
    $("btnBulkClear")?.addEventListener("click", () => {
        selected.clear();
        document.querySelectorAll("#questionTable input[data-select]").forEach((c) => { c.checked = false; });
        document.querySelectorAll("#questionTable tr.qb-selected").forEach((tr) => tr.classList.remove("qb-selected"));
        updateBulkBar();
    });
}

/* =========================================
   FORM ĐÁP ÁN THEO DẠNG CÂU HỎI
========================================= */

const PANES = {
    NHIEU_LUA_CHON: "paneMcq",
    DUNG_SAI: "paneTf",
    GHEP_HOP: "paneMatch",
    DIEN_KHUYET: "paneFill",
};

function showPane() {
    const type = $("questionType").value;
    Object.values(PANES).forEach((id) => $(id).classList.add("d-none"));
    $(PANES[type]).classList.remove("d-none");
    if (type === "DIEN_KHUYET") syncFillInputs();
}

function addTfRow(text = "", value = true) {
    const row = document.createElement("div");
    row.className = "input-group mb-2 tf-row";
    row.innerHTML = `
        <input class="form-control tf-text" placeholder="Nội dung phát biểu" value="${escapeHtml(text)}" />
        <select class="form-select tf-val" style="max-width:110px">
            <option value="true" ${value ? "selected" : ""}>Đúng</option>
            <option value="false" ${value ? "" : "selected"}>Sai</option>
        </select>
        <button type="button" class="btn btn-outline-danger" data-remove>×</button>`;
    $("tfList").appendChild(row);
}

function addMatchRow(left = "", right = "") {
    const row = document.createElement("div");
    row.className = "input-group mb-2 match-row";
    row.innerHTML = `
        <input class="form-control match-left" placeholder="Vế trái" value="${escapeHtml(left)}" />
        <span class="input-group-text">↔</span>
        <input class="form-control match-right" placeholder="Vế phải" value="${escapeHtml(right)}" />
        <button type="button" class="btn btn-outline-danger" data-remove>×</button>`;
    $("matchList").appendChild(row);
}

function syncFillInputs(values) {
    const blanks = ($("questionContent").value.match(/____/g) || []).length;
    const old =
        values ||
        [...document.querySelectorAll(".fill-ans")].map((i) => i.value);

    $("fillList").replaceChildren();

    for (let i = 0; i < blanks; i++) {
        const group = document.createElement("div");
        group.className = "input-group mb-2";
        group.innerHTML = `
            <span class="input-group-text">Ô trống ${i + 1}</span>
            <input class="form-control fill-ans" placeholder="Đáp án đúng" value="${escapeHtml(old[i] || "")}" />`;
        $("fillList").appendChild(group);
    }
}

function buildAnswer(type) {
    if (type === "NHIEU_LUA_CHON") {
        const options = {};
        document.querySelectorAll(".mcq-text").forEach((input) => {
            const text = input.value.trim();
            if (text) options[input.dataset.key] = text;
        });
        if (Object.keys(options).length < 2) {
            throw new Error("Vui lòng nhập ít nhất 2 phương án.");
        }
        const chosen = document.querySelector(
            'input[name="mcqCorrect"]:checked',
        );
        if (!chosen || !options[chosen.value]) {
            throw new Error("Vui lòng chọn một phương án đúng (có nội dung).");
        }
        return { cac_lua_chon: options, dap_an: { dap_an: chosen.value } };
    }

    if (type === "DUNG_SAI") {
        const options = {};
        const answer = {};
        let n = 0;
        document.querySelectorAll(".tf-row").forEach((row) => {
            const text = row.querySelector(".tf-text").value.trim();
            if (!text) return;
            n++;
            options[n] = text;
            answer[n] = row.querySelector(".tf-val").value === "true";
        });
        if (!n) throw new Error("Vui lòng nhập ít nhất 1 phát biểu.");
        return { cac_lua_chon: options, dap_an: answer };
    }

    if (type === "GHEP_HOP") {
        const left = {};
        const right = {};
        const answer = {};
        let n = 0;
        for (const row of document.querySelectorAll(".match-row")) {
            const l = row.querySelector(".match-left").value.trim();
            const r = row.querySelector(".match-right").value.trim();
            if (!l && !r) continue;
            if (!l || !r) throw new Error("Mỗi cặp ghép phải có đủ hai vế.");
            const rightKey = "abcdefghijklmnopqrstuvwxyz"[n];
            n++;
            left[n] = l;
            right[rightKey] = r;
            answer[n] = rightKey;
        }
        if (n < 2) throw new Error("Vui lòng nhập ít nhất 2 cặp ghép.");
        return {
            cac_lua_chon: { cot_trai: left, cot_phai: right },
            dap_an: answer,
        };
    }

    // DIEN_KHUYET
    const blanks = ($("questionContent").value.match(/____/g) || []).length;
    if (!blanks) {
        throw new Error("Nội dung câu hỏi phải có ____ tại chỗ cần điền.");
    }
    const answers = [...document.querySelectorAll(".fill-ans")].map((i) =>
        i.value.trim(),
    );
    if (answers.length !== blanks || answers.some((a) => !a)) {
        throw new Error("Vui lòng nhập đáp án cho tất cả ô trống.");
    }
    return { cac_lua_chon: null, dap_an: { dap_an: answers } };
}

function fillAnswerForm(q) {
    const options =
        q.cac_lua_chon &&
        typeof q.cac_lua_chon === "object" &&
        !Array.isArray(q.cac_lua_chon)
            ? q.cac_lua_chon
            : {};
    const answer = q.dap_an || {};

    if (q.dang_cau_hoi === "NHIEU_LUA_CHON") {
        document.querySelectorAll(".mcq-text").forEach((input) => {
            input.value = options[input.dataset.key] || "";
        });
        const radio = document.querySelector(
            `input[name="mcqCorrect"][value="${answer.dap_an}"]`,
        );
        if (radio) radio.checked = true;
    }

    if (q.dang_cau_hoi === "DUNG_SAI") {
        $("tfList").replaceChildren();
        Object.keys(options).forEach((key) =>
            addTfRow(options[key], answer[key] === true),
        );
    }

    if (q.dang_cau_hoi === "GHEP_HOP") {
        $("matchList").replaceChildren();
        const left = options.cot_trai || {};
        const right = options.cot_phai || {};
        Object.keys(left).forEach((key) =>
            addMatchRow(left[key], right[answer[key]] || ""),
        );
    }

    if (q.dang_cau_hoi === "DIEN_KHUYET") {
        syncFillInputs(Array.isArray(answer.dap_an) ? answer.dap_an : []);
    }
}

function collectQuestionForm() {
    const type = $("questionType").value;
    const { cac_lua_chon, dap_an } = buildAnswer(type);

    return {
        ma_hoc_phan: Number($("questionCourse").value),
        ma_lien_ket_chuong_cdr: Number($("questionLink").value),
        dang_cau_hoi: type,
        muc_do_kho: $("questionDifficulty").value,
        noi_dung_cau_hoi: $("questionContent").value.trim(),
        cac_lua_chon,
        dap_an,
        giai_thich: $("questionExplanation").value.trim(),
        trang_thai: $("questionStatus").value,
    };
}

/* =========================================
   MỞ / LƯU / ĐỔI TRẠNG THÁI
========================================= */

function resetQuestionForm() {
    $("questionForm").reset();
    $("questionId").value = "";
    $("questionModalTitle").textContent = "Thêm câu hỏi";
    $("btnSave").textContent = "Lưu câu hỏi";
    $("questionStatus").value = "HOAT_DONG";
    updateLinkSelect();

    $("tfList").replaceChildren();
    $("matchList").replaceChildren();
    $("fillList").replaceChildren();
    addTfRow();
    addTfRow();
    addMatchRow();
    addMatchRow();
    showPane();
}

function openAddModal() {
    clearMessage();
    resetQuestionForm();
    setReadOnly(false);
    modal.show();
}

function setReadOnly(readOnly) {
    // Chế độ xem của giảng viên: khoá toàn bộ ô nhập, ẩn nút lưu và nút thêm/xoá dòng đáp án
    $("questionForm")
        .querySelectorAll("input, select, textarea")
        .forEach((el) => {
            if (el.type !== "hidden") el.disabled = readOnly;
        });
    $("questionForm")
        .querySelectorAll("[data-remove], #btnAddTf, #btnAddMatch")
        .forEach((el) => el.classList.toggle("d-none", readOnly));
    $("btnSave").classList.toggle("d-none", readOnly);
}

function openEditModal(id, readOnly = false) {
    const q = questions.find((item) => Number(item.ma_cau_hoi) === Number(id));

    if (!q) {
        showMessage(
            "Không tìm thấy câu hỏi trong danh sách hiện tại. Hãy tải lại dữ liệu.",
            "warning",
        );
        return;
    }

    clearMessage();
    resetQuestionForm();

    $("questionId").value = q.ma_cau_hoi;
    $("questionCourse").value = String(q.ma_hoc_phan);

    updateLinkSelect(q.ma_lien_ket_chuong_cdr);

    $("questionType").value = q.dang_cau_hoi;
    $("questionDifficulty").value = q.muc_do_kho;
    $("questionContent").value = q.noi_dung_cau_hoi || "";
    $("questionExplanation").value = q.giai_thich || "";
    $("questionStatus").value = q.trang_thai;

    showPane();
    fillAnswerForm(q);

    $("questionModalTitle").textContent = readOnly
        ? `Câu hỏi ${q.ma_cau_hoi_code}`
        : `Cập nhật câu hỏi ${q.ma_cau_hoi_code}`;
    $("btnSave").textContent = "Lưu thay đổi";
    setReadOnly(readOnly);

    modal.show();
}

async function saveQuestion(event) {
    event.preventDefault();
    clearMessage();

    const saveButton = $("btnSave");

    try {
        const id = $("questionId").value;
        const payload = collectQuestionForm();

        saveButton.disabled = true;
        saveButton.textContent = "Đang lưu...";

        if (id) {
            await api(`${API}/${encodeURIComponent(id)}`, {
                method: "PUT",
                body: JSON.stringify(payload),
            });
        } else {
            const created = await api(API, {
                method: "POST",
                body: JSON.stringify(payload),
            });
            payload.createdMessage = created.message;
        }

        modal.hide();
        showMessage(
            id ? "Cập nhật câu hỏi thành công." : payload.createdMessage || "Thêm câu hỏi thành công.",
        );

        await loadQuestions();
    } catch (error) {
        showMessage(error.message, "danger");
    } finally {
        saveButton.disabled = false;
        saveButton.textContent = $("questionId").value
            ? "Lưu thay đổi"
            : "Lưu câu hỏi";
    }
}

async function changeStatus(id, currentStatus) {
    const newStatus =
        currentStatus === "NGUNG_HOAT_DONG" ? "HOAT_DONG" : "NGUNG_HOAT_DONG";

    const action =
        newStatus === "HOAT_DONG" ? "kích hoạt lại" : "ngừng sử dụng";

    if (!await QMDialog.confirm(`${action === "kích hoạt lại" ? "Kích hoạt lại" : "Ngừng sử dụng"} câu hỏi này?`)) {
        return;
    }

    try {
        await api(`${API}/${encodeURIComponent(id)}/status`, {
            method: "PATCH",
            body: JSON.stringify({ trang_thai: newStatus }),
        });

        showMessage("Đổi trạng thái câu hỏi thành công.");
        await loadQuestions();
    } catch (error) {
        showMessage(error.message, "danger");
    }
}

/* =========================================
   IMPORT: 4 ô tải file theo 4 dạng câu hỏi
========================================= */

const IMPORT_TYPES = ["NHIEU_LUA_CHON", "DUNG_SAI", "GHEP_HOP", "DIEN_KHUYET"];
const IMPORT_MAX_SIZE = 5 * 1024 * 1024;

let importRows = [];
let importErrors = [];
let importWarnings = [];
let importNotes = []; // dòng sẽ tạo mới chương / CĐR
let importCreate = { chuong: 0, chuan_dau_ra: 0 };
let importReady = false;

const importInput = (type) => $(`importFile_${type}`);

function selectedImportFiles() {
    return IMPORT_TYPES.map((type) => ({
        type,
        file: importInput(type).files[0] || null,
    })).filter((item) => item.file);
}

function showImportMessage(message, type = "info") {
    const element = $("importMessage");
    element.className = `alert alert-${type}`;
    element.textContent = message;
    element.classList.remove("d-none");
}

function resetImportPreview() {
    importRows = [];
    importErrors = [];
    importWarnings = [];
    importNotes = [];
    importCreate = { chuong: 0, chuan_dau_ra: 0 };
    importReady = false;

    $("importSummary").classList.add("d-none");
    $("importPreviewSection").classList.add("d-none");
    $("importMessage").classList.add("d-none");
    $("importPreviewTable").innerHTML = "";
    $("btnConfirmImport").disabled = true;
}

// Đánh dấu ô nào đã có file và cập nhật chữ trên nút kiểm tra
function updateImportCards() {
    IMPORT_TYPES.forEach((type) => {
        const input = importInput(type);
        const file = input.files[0];
        const card = input.closest(".qb-import-card");
        card.classList.toggle("has-file", Boolean(file));
        card.querySelector(".qb-import-file").textContent = file
            ? `${file.name} · ${Math.max(1, Math.round(file.size / 1024))} KB`
            : "Chưa chọn file";
    });

    const count = selectedImportFiles().length;
    $("btnPreviewImport").innerHTML =
        `<i class="bi bi-search me-1"></i> Kiểm tra và xem trước${count ? ` (${count} file)` : ""}`;
}

function clearImportFiles() {
    IMPORT_TYPES.forEach((type) => {
        importInput(type).value = "";
    });
    resetImportPreview();
    updateImportCards();
}

async function previewImportFiles() {
    const selected = selectedImportFiles();

    resetImportPreview();

    if (!selected.length) {
        showImportMessage(
            "Vui lòng chọn file cho ít nhất một dạng câu hỏi.",
            "warning",
        );
        return;
    }

    for (const { type, file } of selected) {
        if (!/\.(csv|xlsx|xls)$/i.test(file.name)) {
            showImportMessage(
                `File ${TYPE_LABELS[type]} (${file.name}) không đúng định dạng CSV, XLS hoặc XLSX.`,
                "danger",
            );
            return;
        }
        if (file.size > IMPORT_MAX_SIZE) {
            showImportMessage(
                `File ${TYPE_LABELS[type]} (${file.name}) vượt quá giới hạn 5 MB.`,
                "danger",
            );
            return;
        }
    }

    const button = $("btnPreviewImport");
    button.disabled = true;
    button.textContent = "Đang kiểm tra...";

    try {
        const formData = new FormData();
        // Tên field là mã dạng câu hỏi để server biết file nào thuộc dạng nào
        selected.forEach(({ type, file }) => formData.append(type, file));

        // Không đặt Content-Type thủ công khi gửi FormData.
        const response = await fetch(`${API}/import/preview`, {
            method: "POST",
            body: formData,
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || !data.success) {
            throw new Error(data.message || "Không kiểm tra được file.");
        }

        importRows = data.rows || [];
        importErrors = data.errors || [];
        importWarnings = data.warnings || [];
        importNotes = data.notes || [];
        importCreate = data.tao_moi || { chuong: 0, chuan_dau_ra: 0 };

        $("importTotal").textContent = data.total ?? importRows.length;
        $("importValid").textContent = data.valid ?? 0;
        $("importInvalid").textContent = data.invalid ?? importErrors.length;
        $("importWarned").textContent = data.warned ?? importWarnings.length;

        $("importSummary").classList.remove("d-none");
        $("importPreviewSection").classList.remove("d-none");

        renderImportPreview();

        importReady = importRows.length > 0 && importErrors.length === 0;
        $("btnConfirmImport").disabled = !importReady;

        if (!importReady) {
            showImportMessage(
                "File có dữ liệu lỗi. Hãy sửa file và kiểm tra lại trước khi nhập.",
                "warning",
            );
        } else if (importWarnings.length) {
            showImportMessage(
                `Dữ liệu hợp lệ nhưng có ${importWarnings.length} câu bị cảnh báo trùng nội dung. Hãy xem lại trước khi xác nhận nhập.`,
                "warning",
            );
        } else {
            const parts = [
                importCreate.chuong ? `${importCreate.chuong} chương` : "",
                importCreate.chuan_dau_ra ? `${importCreate.chuan_dau_ra} chuẩn đầu ra` : "",
                importCreate.lien_ket ? `${importCreate.lien_ket} liên kết chương – CĐR` : "",
            ].filter(Boolean);
            showImportMessage(
                `Dữ liệu hợp lệ. ${parts.length ? `Hệ thống sẽ tự tạo ${parts.join(" và ")} mới. ` : ""}Bấm Xác nhận nhập; ma trận sẽ tự tổng hợp.`,
                "success",
            );
        }
    } catch (error) {
        showImportMessage(error.message, "danger");
    } finally {
        button.disabled = false;
        updateImportCards();
    }
}

function renderImportPreview() {
    const errorsByIndex = new Map();
    const warningsByIndex = new Map();

    importErrors.forEach((item) => {
        errorsByIndex.set(Number(item.index), item.loi || []);
    });
    importWarnings.forEach((item) => {
        warningsByIndex.set(Number(item.index), item.canh_bao || []);
    });
    const notesByIndex = new Map(
        importNotes.map((item) => [Number(item.index), item.ghi_chu || []]),
    );

    if (!importRows.length) {
        $("importPreviewTable").innerHTML = `
            <tr>
                <td colspan="8" class="text-center py-4">
                    Không có dữ liệu xem trước.
                </td>
            </tr>
        `;
        return;
    }

    const list = (items, cls) => `
        <ul class="small ${cls} mt-2 mb-0 ps-3">
            ${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}
        </ul>`;

    $("importPreviewTable").innerHTML = importRows
        .map((row, index) => {
            const errors = errorsByIndex.get(index) || [];
            const warnings = warningsByIndex.get(index) || [];
            const content = String(row.noi_dung_cau_hoi || "");

            let status =
                '<span class="badge bg-success-subtle text-success">Hợp lệ</span>';
            if (errors.length) {
                status = `<span class="badge bg-danger">Có lỗi</span>${list(errors, "text-danger")}`;
            } else if (warnings.length) {
                status = `<span class="badge bg-warning-subtle text-warning-emphasis">Cảnh báo</span>${list(warnings, "text-warning-emphasis")}`;
            } else if ((notesByIndex.get(index) || []).length) {
                status = `<span class="badge bg-success-subtle text-success">Hợp lệ</span>${list(notesByIndex.get(index), "text-primary")}`;
            }

            return `
                <tr class="${errors.length ? "table-danger" : warnings.length ? "table-warning" : ""}">
                    <td>${escapeHtml(TYPE_LABELS[row.dang_cau_hoi] || row.dang_cau_hoi)}</td>
                    <td>${escapeHtml(row.dong)}</td>
                    <td class="fw-semibold">${row.ma_cau_hoi_code ? escapeHtml(row.ma_cau_hoi_code) : '<span class="text-secondary fst-italic">(tự sinh)</span>'}</td>
                    <td>${escapeHtml(row.ma_hoc_phan_code)}</td>
                    <td>
                        ${escapeHtml(row.ma_chuong_code)}
                        <div class="small text-secondary">${escapeHtml(row.ma_chuan_code)}</div>
                    </td>
                    <td>${escapeHtml(DIFFICULTY_LABELS[row.muc_do_kho] || row.muc_do_kho)}</td>
                    <td style="min-width: 220px; max-width: 340px;">
                        ${escapeHtml(content.slice(0, 150))}${content.length > 150 ? "…" : ""}
                    </td>
                    <td style="min-width: 220px;">${status}</td>
                </tr>
            `;
        })
        .join("");
}

async function confirmImport() {
    if (!importReady || !importRows.length) {
        showImportMessage(
            "Vui lòng kiểm tra file và sửa tất cả lỗi trước khi nhập.",
            "warning",
        );
        return;
    }

    if (
        !await QMDialog.confirm(
            `Nhập ${importRows.length} câu hỏi?`,
        )
    ) {
        return;
    }

    const button = $("btnConfirmImport");
    button.disabled = true;
    button.textContent = "Đang nhập dữ liệu...";

    try {
        const response = await fetch(`${API}/import/commit`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rows: importRows }),
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || !data.success) {
            if (Array.isArray(data.errors) && data.errors.length) {
                importErrors = data.errors;
                renderImportPreview();

                $("importInvalid").textContent = importErrors.length;
                $("importValid").textContent = Math.max(
                    0,
                    importRows.length - importErrors.length,
                );

                importReady = false;
            }

            throw new Error(data.message || "Không nhập được câu hỏi.");
        }

        importModal.hide();
        clearImportFiles();

        showImportedMessage(data.message || `Nhập thành công ${data.imported || 0} câu hỏi.`);

        await loadQuestions();
    } catch (error) {
        showImportMessage(error.message, "danger");
    } finally {
        button.disabled = !importReady;
        button.innerHTML =
            '<i class="bi bi-database-check me-1"></i> Xác nhận nhập';
    }
}

/* =========================================
   GẮN SỰ KIỆN (mỗi sự kiện chỉ một lần)
========================================= */

if (CAN_EDIT) $("btnAdd").addEventListener("click", openAddModal);
else {
    // Giảng viên: chỉ xem danh sách câu hỏi, không có cột thao tác
    document.querySelectorAll("#btnAdd, #btnImport, #questionActionHead").forEach((el) => el.remove());
}
$("questionForm").addEventListener("submit", saveQuestion);

$("questionCourse").addEventListener("change", () => updateLinkSelect());

$("questionType").addEventListener("change", () => showPane());
$("questionContent").addEventListener("input", () => {
    if ($("questionType").value === "DIEN_KHUYET") syncFillInputs();
});
$("btnAddTf").addEventListener("click", () => addTfRow());
$("btnAddMatch").addEventListener("click", () => addMatchRow());

["tfList", "matchList"].forEach((id) =>
    $(id).addEventListener("click", (event) => {
        const btn = event.target.closest("[data-remove]");
        if (btn) btn.parentElement.remove();
    }),
);

$("filterForm").addEventListener("submit", (event) => {
    event.preventDefault();
    clearMessage();
    loadQuestions();
});

$("btnReset").addEventListener("click", () => {
    setTimeout(() => {
        clearMessage();
        loadQuestions();
    }, 0);
});

$("questionTable").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;

    const { action, id, status } = button.dataset;

    if (!CAN_EDIT) {
        return;
    } else if (action === "edit") {
        openEditModal(id);
    } else if (action === "status") {
        changeStatus(id, status);
    }
});


$("btnImport")?.addEventListener("click", () => {
    clearImportFiles();
    importModal.show();
});

IMPORT_TYPES.forEach((type) => {
    importInput(type).addEventListener("change", () => {
        resetImportPreview();
        updateImportCards();
    });
});

$("btnPreviewImport").addEventListener("click", previewImportFiles);
$("btnClearImportFiles").addEventListener("click", clearImportFiles);
$("btnConfirmImport").addEventListener("click", confirmImport);

/* =========================================
   KHỞI TẠO
========================================= */

async function init() {
    try {
        await loadOptions();
        await loadQuestions();
    } catch (error) {
        showMessage(`Không thể khởi tạo màn hình: ${error.message}`, "danger");
    }
}

init();
