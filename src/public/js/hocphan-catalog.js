(() => {
    const $ = (id) => document.getElementById(id);

    const API = "/api/hocphan";

    let selectedCourseId = "";
    let chapters = [];
    let outcomes = [];
    let links = [];

    const escapeHtml = (value = "") =>
        String(value).replace(
            /[&<>"']/g,
            (char) =>
                ({
                    "&": "&amp;",
                    "<": "&lt;",
                    ">": "&gt;",
                    '"': "&quot;",
                    "'": "&#039;",
                })[char],
        );

    async function request(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {}),
            },
        });

        const data = await response.json().catch(() => ({}));

        if (!response.ok || data.success === false) {
            throw new Error(data.message || "Có lỗi xảy ra.");
        }

        return data;
    }

    function showMessage(message, type = "success") {
        const alertBox = $("courseAlert");

        if (alertBox) {
            alertBox.textContent = message;
            alertBox.className = `catalog-alert show ${type}`;

            setTimeout(() => {
                alertBox.classList.remove("show");
            }, 3200);
        } else {
            alert(message);
        }
    }

    function statusLabel(status) {
        return status === "HOAT_DONG"
            ? '<span class="catalog-status status-active">Đang hoạt động</span>'
            : '<span class="catalog-status status-inactive">Ngừng hoạt động</span>';
    }

    function emptyRow(colspan, message) {
        return `
            <tr>
                <td colspan="${colspan}" class="text-center text-muted py-4">
                    ${escapeHtml(message)}
                </td>
            </tr>
        `;
    }

    // =========================
    // TẢI HỌC PHẦN
    // =========================

    async function loadCourseOptions() {
        const data = await request(`${API}?trang_thai=HOAT_DONG`);

        const select = $("academicCourseSelect");
        const keep = select.value;
        if (select.tomselect) select.tomselect.destroy();

        select.innerHTML = `
        <option value="">Chọn học phần</option>
        ${(data.courses || [])
            .map(
                (course) => `
                    <option value="${course.ma_hoc_phan}">
                        ${escapeHtml(course.ma_hoc_phan_code)} - ${escapeHtml(course.ten_hoc_phan)}
                    </option>
                `,
            )
            .join("")}
    `;

        // Đưa ô chọn về vị trí hiển thị ban đầu
        select.selectedIndex = 0;
        if (keep && [...select.options].some((o) => o.value === keep)) {
            select.value = keep;
        }
        select.scrollLeft = 0;

        document.dispatchEvent(new CustomEvent("academic-courses-loaded"));
    }
    // Cho trang học phần nạp lại danh sách sau khi thêm / đổi trạng thái
    window.reloadAcademicCourses = loadCourseOptions;

    function setManagementEnabled(enabled) {
        ["addChapterBtn", "addOutcomeBtn", "addLinkBtn"].forEach((id) => {
            if ($(id)) $(id).disabled = !enabled;
        });
    }

    // =========================
    // CHƯƠNG KIẾN THỨC
    // =========================

    async function loadChapters() {
        if (!selectedCourseId) return;

        const data = await request(
            `${API}/chuong?ma_hoc_phan=${selectedCourseId}`,
        );

        chapters = data.chapters || [];

        renderChapters();
        renderChapterOptions();
    }

    function renderChapters() {
        const tbody = $("chapterTableBody");

        if (!chapters.length) {
            tbody.innerHTML = emptyRow(6, "Chưa có chương kiến thức.");
            return;
        }

        tbody.innerHTML = chapters
            .map((chapter) => {
                const parent = chapters.find(
                    (item) =>
                        Number(item.ma_chuong) ===
                        Number(chapter.ma_chuong_cha),
                );

                return `
                <tr>
                    <td>
                        <span class="catalog-code">
                            ${escapeHtml(chapter.ma_chuong_code)}
                        </span>
                    </td>
                    <td>
                        <strong>${escapeHtml(chapter.ten_chuong)}</strong>
                        <small class="d-block text-muted">
                            ${escapeHtml(chapter.mo_ta || "Chưa có mô tả")}
                        </small>
                    </td>
                    <td>${parent ? escapeHtml(parent.ten_chuong) : "—"}</td>
                    <td>${Number(chapter.thu_tu_hien_thi)}</td>
                    <td>${statusLabel(chapter.trang_thai)}</td>
                    <td class="text-end text-nowrap">
                        <button class="catalog-action"
                            title="Chỉnh sửa"
                            data-action="edit-chapter"
                            data-id="${chapter.ma_chuong}">
                            <i class="bi bi-pencil"></i>
                        </button>
                        <button class="catalog-action"
                            title="Đổi trạng thái"
                            data-action="status-chapter"
                            data-id="${chapter.ma_chuong}">
                            <i class="bi ${
                                chapter.trang_thai === "HOAT_DONG"
                                    ? "bi-pause-circle"
                                    : "bi-play-circle"
                            }"></i>
                        </button>
                    </td>
                </tr>
            `;
            })
            .join("");
    }

    function renderChapterOptions() {
        const parentSelect = $("chapterParent");
        const linkSelect = $("linkChapter");

        const activeChapters = chapters.filter(
            (chapter) => chapter.trang_thai === "HOAT_DONG",
        );

        parentSelect.innerHTML =
            '<option value="">Không có chương cha</option>' +
            chapters
                .map(
                    (chapter) => `
                <option value="${chapter.ma_chuong}">
                    ${escapeHtml(chapter.ma_chuong_code)}
                    - ${escapeHtml(chapter.ten_chuong)}
                </option>
            `,
                )
                .join("");

        // Đã bỏ phần "Liên kết chương – CĐR" khỏi trang
        if (!linkSelect) return;
        const currentLinkChapter = linkSelect.value;

        linkSelect.innerHTML =
            '<option value="">Chọn chương</option>' +
            activeChapters
                .map(
                    (chapter) => `
                <option value="${chapter.ma_chuong}">
                    ${escapeHtml(chapter.ma_chuong_code)}
                    - ${escapeHtml(chapter.ten_chuong)}
                </option>
            `,
                )
                .join("");

        if (
            activeChapters.some(
                (chapter) => String(chapter.ma_chuong) === currentLinkChapter,
            )
        ) {
            linkSelect.value = currentLinkChapter;
        }
    }

    function resetChapterForm() {
        $("chapterForm").reset();
        $("chapterId").value = "";
        $("chapterOrder").value = 1;
        $("chapterStatus").value = "HOAT_DONG";
        $("chapterFormTitle").textContent = "Thêm chương mới";
        $("chapterError").textContent = "";
        $("chapterForm").classList.add("d-none");
    }

    function openChapterForm(chapter = null) {
        $("chapterForm").reset();

        $("chapterForm").classList.remove("d-none");
        $("chapterError").textContent = "";

        if (chapter) {
            $("chapterId").value = chapter.ma_chuong;
            $("chapterCode").value = chapter.ma_chuong_code;
            $("chapterName").value = chapter.ten_chuong;
            $("chapterParent").value = chapter.ma_chuong_cha || "";
            $("chapterOrder").value = chapter.thu_tu_hien_thi;
            $("chapterDescription").value = chapter.mo_ta || "";
            $("chapterStatus").value = chapter.trang_thai;

            $("chapterFormTitle").textContent = "Cập nhật chương";
        } else {
            $("chapterId").value = "";
            $("chapterOrder").value = chapters.length + 1;
            $("chapterStatus").value = "HOAT_DONG";

            $("chapterFormTitle").textContent = "Thêm chương mới";
        }

        $("chapterForm").scrollIntoView({
            behavior: "smooth",
            block: "center",
        });
    }

    async function saveChapter(event) {
        event.preventDefault();

        const id = $("chapterId").value;

        const body = {
            ma_hoc_phan: Number(selectedCourseId),
            ma_chuong_cha: $("chapterParent").value || null,
            ma_chuong_code: $("chapterCode").value.trim().toUpperCase(),
            ten_chuong: $("chapterName").value.trim(),
            mo_ta: $("chapterDescription").value.trim(),
            thu_tu_hien_thi: Number($("chapterOrder").value),
            trang_thai: $("chapterStatus").value,
        };

        const button = $("saveChapterBtn");

        button.disabled = true;
        button.textContent = "Đang lưu...";

        try {
            const data = await request(
                id ? `${API}/chuong/${id}` : `${API}/chuong`,
                {
                    method: id ? "PUT" : "POST",
                    body: JSON.stringify(body),
                },
            );

            resetChapterForm();
            await loadChapters();

            showMessage(data.message);
        } catch (error) {
            $("chapterError").textContent = error.message;
        } finally {
            button.disabled = false;
            button.textContent = "Lưu chương";
        }
    }

    async function changeChapterStatus(id) {
        const chapter = chapters.find(
            (item) => Number(item.ma_chuong) === Number(id),
        );

        if (!chapter) return;

        const nextStatus =
            chapter.trang_thai === "HOAT_DONG"
                ? "NGUNG_HOAT_DONG"
                : "HOAT_DONG";

        const action =
            nextStatus === "HOAT_DONG" ? "kích hoạt" : "ngừng hoạt động";

        if (
            !await QMDialog.confirm(
                `${action === "kích hoạt" ? "Kích hoạt" : "Ngừng"} chương "${chapter.ten_chuong}"?`,
            )
        ) {
            return;
        }

        const data = await request(`${API}/chuong/${id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ trang_thai: nextStatus }),
        });

        await loadChapters();
        showMessage(data.message);
    }

    // =========================
    // CHUẨN ĐẦU RA
    // =========================

    async function loadOutcomes() {
        if (!selectedCourseId) return;

        const data = await request(
            `${API}/chuan-dau-ra?ma_hoc_phan=${selectedCourseId}`,
        );

        outcomes = data.outcomes || [];

        renderOutcomes();
        renderOutcomeOptions();
    }

    function renderOutcomes() {
        const tbody = $("outcomeTableBody");

        if (!outcomes.length) {
            tbody.innerHTML = emptyRow(5, "Chưa có chuẩn đầu ra.");
            return;
        }

        tbody.innerHTML = outcomes
            .map(
                (outcome) => `
            <tr>
                <td>
                    <span class="catalog-code">
                        ${escapeHtml(outcome.ma_chuan_code)}
                    </span>
                </td>
                <td style="min-width: 250px; white-space: normal;">
                    ${escapeHtml(outcome.noi_dung_chuan_dau_ra)}
                </td>
                <td>${Number(outcome.thu_tu_hien_thi)}</td>
                <td>${statusLabel(outcome.trang_thai)}</td>
                <td class="text-end text-nowrap">
                    <button class="catalog-action"
                        title="Chỉnh sửa"
                        data-action="edit-outcome"
                        data-id="${outcome.ma_chuan_dau_ra}">
                        <i class="bi bi-pencil"></i>
                    </button>
                    <button class="catalog-action"
                        title="Đổi trạng thái"
                        data-action="status-outcome"
                        data-id="${outcome.ma_chuan_dau_ra}">
                        <i class="bi ${
                            outcome.trang_thai === "HOAT_DONG"
                                ? "bi-pause-circle"
                                : "bi-play-circle"
                        }"></i>
                    </button>
                </td>
            </tr>
        `,
            )
            .join("");
    }

    function renderOutcomeOptions() {
        const select = $("linkOutcome");
        if (!select) return;
        const current = select.value;

        const activeOutcomes = outcomes.filter(
            (outcome) => outcome.trang_thai === "HOAT_DONG",
        );

        select.innerHTML =
            '<option value="">Chọn chuẩn đầu ra</option>' +
            activeOutcomes
                .map(
                    (outcome) => `
                <option value="${outcome.ma_chuan_dau_ra}">
                    ${escapeHtml(outcome.ma_chuan_code)}
                    - ${escapeHtml(outcome.noi_dung_chuan_dau_ra)}
                </option>
            `,
                )
                .join("");

        if (
            activeOutcomes.some(
                (outcome) => String(outcome.ma_chuan_dau_ra) === current,
            )
        ) {
            select.value = current;
        }
    }

    function resetOutcomeForm() {
        $("outcomeForm").reset();
        $("outcomeId").value = "";
        $("outcomeOrder").value = 1;
        $("outcomeStatus").value = "HOAT_DONG";
        $("outcomeFormTitle").textContent = "Thêm chuẩn đầu ra";
        $("outcomeError").textContent = "";
        $("outcomeForm").classList.add("d-none");
    }

    function openOutcomeForm(outcome = null) {
        $("outcomeForm").reset();
        $("outcomeForm").classList.remove("d-none");
        $("outcomeError").textContent = "";

        if (outcome) {
            $("outcomeId").value = outcome.ma_chuan_dau_ra;
            $("outcomeCode").value = outcome.ma_chuan_code;
            $("outcomeContent").value = outcome.noi_dung_chuan_dau_ra;
            $("outcomeOrder").value = outcome.thu_tu_hien_thi;
            $("outcomeStatus").value = outcome.trang_thai;

            $("outcomeFormTitle").textContent = "Cập nhật chuẩn đầu ra";
        } else {
            $("outcomeId").value = "";
            $("outcomeOrder").value = outcomes.length + 1;
            $("outcomeStatus").value = "HOAT_DONG";

            $("outcomeFormTitle").textContent = "Thêm chuẩn đầu ra";
        }

        $("outcomeForm").scrollIntoView({
            behavior: "smooth",
            block: "center",
        });
    }

    async function saveOutcome(event) {
        event.preventDefault();

        const id = $("outcomeId").value;

        const body = {
            ma_hoc_phan: Number(selectedCourseId),
            ma_chuan_code: $("outcomeCode").value.trim().toUpperCase(),
            noi_dung_chuan_dau_ra: $("outcomeContent").value.trim(),
            thu_tu_hien_thi: Number($("outcomeOrder").value),
            trang_thai: $("outcomeStatus").value,
        };

        const button = $("saveOutcomeBtn");

        button.disabled = true;
        button.textContent = "Đang lưu...";

        try {
            const data = await request(
                id ? `${API}/chuan-dau-ra/${id}` : `${API}/chuan-dau-ra`,
                {
                    method: id ? "PUT" : "POST",
                    body: JSON.stringify(body),
                },
            );

            resetOutcomeForm();
            await loadOutcomes();

            showMessage(data.message);
        } catch (error) {
            $("outcomeError").textContent = error.message;
        } finally {
            button.disabled = false;
            button.textContent = "Lưu CĐR";
        }
    }

    async function changeOutcomeStatus(id) {
        const outcome = outcomes.find(
            (item) => Number(item.ma_chuan_dau_ra) === Number(id),
        );

        if (!outcome) return;

        const nextStatus =
            outcome.trang_thai === "HOAT_DONG"
                ? "NGUNG_HOAT_DONG"
                : "HOAT_DONG";

        const action =
            nextStatus === "HOAT_DONG" ? "kích hoạt" : "ngừng hoạt động";

        if (
            !await QMDialog.confirm(
                `${action === "kích hoạt" ? "Kích hoạt" : "Ngừng"} CĐR ${outcome.ma_chuan_code}?`,
            )
        ) {
            return;
        }

        const data = await request(`${API}/chuan-dau-ra/${id}/status`, {
            method: "PATCH",
            body: JSON.stringify({ trang_thai: nextStatus }),
        });

        await loadOutcomes();
        showMessage(data.message);
    }

    // =========================
    // LIÊN KẾT CHƯƠNG - CĐR
    // =========================

    async function loadLinks() {
        if (!$("linkChapter")) return;
        const chapterId = $("linkChapter").value;

        if (!chapterId) {
            links = [];
            $("linkTableBody").innerHTML = emptyRow(4, "Vui lòng chọn chương.");
            $("linkChapterName").textContent = "Chưa chọn chương";
            return;
        }

        const chapter = chapters.find(
            (item) => Number(item.ma_chuong) === Number(chapterId),
        );

        $("linkChapterName").textContent = chapter ? chapter.ten_chuong : "";

        const data = await request(`${API}/lien-ket?ma_chuong=${chapterId}`);

        links = data.links || [];

        renderLinks();
    }

    function renderLinks() {
        const tbody = $("linkTableBody");

        if (!links.length) {
            tbody.innerHTML = emptyRow(
                4,
                "Chương này chưa được liên kết với chuẩn đầu ra nào.",
            );
            return;
        }

        tbody.innerHTML = links
            .map(
                (link) => `
            <tr>
                <td>
                    <span class="catalog-code">
                        ${escapeHtml(link.ma_chuan_code)}
                    </span>
                </td>
                <td style="min-width: 250px; white-space: normal;">
                    ${escapeHtml(link.noi_dung_chuan_dau_ra)}
                </td>
                <td>${escapeHtml(link.ghi_chu || "—")}</td>
                <td class="text-end">
                    <button class="catalog-action text-danger"
                        title="Gỡ liên kết"
                        data-action="delete-link"
                        data-id="${link.ma_lien_ket}">
                        <i class="bi bi-trash"></i>
                    </button>
                </td>
            </tr>
        `,
            )
            .join("");
    }

    async function createLink(event) {
        event.preventDefault();

        const body = {
            ma_hoc_phan: Number(selectedCourseId),
            ma_chuong: Number($("linkChapter").value),
            ma_chuan_dau_ra: Number($("linkOutcome").value),
            ghi_chu: $("linkNote").value.trim(),
        };

        if (!body.ma_chuong || !body.ma_chuan_dau_ra) {
            $("linkError").textContent =
                "Vui lòng chọn chương và chuẩn đầu ra.";
            return;
        }

        const button = $("addLinkBtn");

        button.disabled = true;

        try {
            const data = await request(`${API}/lien-ket`, {
                method: "POST",
                body: JSON.stringify(body),
            });

            $("linkOutcome").value = "";
            $("linkNote").value = "";
            $("linkError").textContent = "";

            await loadLinks();

            showMessage(data.message);
        } catch (error) {
            $("linkError").textContent = error.message;
        } finally {
            button.disabled = false;
        }
    }

    async function deleteLink(id) {
        const link = links.find(
            (item) => Number(item.ma_lien_ket) === Number(id),
        );

        if (!link) return;

        if (
            !await QMDialog.confirm(
                `Gỡ liên kết CĐR ${link.ma_chuan_code}?`,
            )
        ) {
            return;
        }

        const data = await request(`${API}/lien-ket/${id}`, {
            method: "DELETE",
        });

        await loadLinks();
        showMessage(data.message);
    }

    // =========================
    // CHỌN HỌC PHẦN
    // =========================

    async function loadSelectedCourse() {
        selectedCourseId = $("academicCourseSelect").value;

        resetChapterForm();
        resetOutcomeForm();

        if (!selectedCourseId) {
            setManagementEnabled(false);

            $("chapterTableBody").innerHTML = emptyRow(
                6,
                "Vui lòng chọn học phần.",
            );

            $("outcomeTableBody").innerHTML = emptyRow(
                5,
                "Vui lòng chọn học phần.",
            );

            if ($("linkChapter"))
                $("linkChapter").innerHTML =
                    '<option value="">Chọn chương</option>';

            if ($("linkOutcome"))
                $("linkOutcome").innerHTML =
                    '<option value="">Chọn chuẩn đầu ra</option>';

            await loadLinks();
            return;
        }

        setManagementEnabled(true);

        try {
            await Promise.all([loadChapters(), loadOutcomes()]);

            await loadLinks();
        } catch (error) {
            showMessage(error.message, "error");
        }
    }

    // =========================
    // GẮN SỰ KIỆN
    // =========================

    $("academicCourseSelect").addEventListener("change", loadSelectedCourse);

    $("addChapterBtn").addEventListener("click", () => {
        openChapterForm();
    });

    $("cancelChapterBtn").addEventListener("click", resetChapterForm);
    $("chapterForm").addEventListener("submit", saveChapter);

    $("chapterTableBody").addEventListener("click", async (event) => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const id = Number(button.dataset.id);

        try {
            if (button.dataset.action === "edit-chapter") {
                const chapter = chapters.find(
                    (item) => Number(item.ma_chuong) === id,
                );

                if (chapter) openChapterForm(chapter);
            }

            if (button.dataset.action === "status-chapter") {
                await changeChapterStatus(id);
            }
        } catch (error) {
            showMessage(error.message, "error");
        }
    });

    $("addOutcomeBtn").addEventListener("click", () => {
        openOutcomeForm();
    });

    $("cancelOutcomeBtn").addEventListener("click", resetOutcomeForm);
    $("outcomeForm").addEventListener("submit", saveOutcome);

    $("outcomeTableBody").addEventListener("click", async (event) => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const id = Number(button.dataset.id);

        try {
            if (button.dataset.action === "edit-outcome") {
                const outcome = outcomes.find(
                    (item) => Number(item.ma_chuan_dau_ra) === id,
                );

                if (outcome) openOutcomeForm(outcome);
            }

            if (button.dataset.action === "status-outcome") {
                await changeOutcomeStatus(id);
            }
        } catch (error) {
            showMessage(error.message, "error");
        }
    });

    $("linkChapter")?.addEventListener("change", () => {
        loadLinks().catch((error) => showMessage(error.message, "error"));
    });

    $("linkForm")?.addEventListener("submit", createLink);

    $("linkTableBody")?.addEventListener("click", async (event) => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        if (button.dataset.action === "delete-link") {
            try {
                await deleteLink(Number(button.dataset.id));
            } catch (error) {
                showMessage(error.message, "error");
            }
        }
    });

    // =========================
    // KHỞI TẠO
    // =========================

    async function init() {
        setManagementEnabled(false);

        try {
            await loadCourseOptions();
        } catch (error) {
            $("academicCourseSelect").innerHTML =
                '<option value="">Không thể tải học phần</option>';

            showMessage(error.message, "error");
        }
    }

    init();
})();
