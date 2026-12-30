(() => {
    const $ = (id) => document.getElementById(id);
    const modal = new bootstrap.Modal($("courseModal"));
    let courses = [];
    let toastTimer;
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
    const showAlert = (message, type = "success") => {
        const box = $("courseAlert");
        box.textContent = message;
        box.className = `catalog-alert show ${type}`;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => box.classList.remove("show"), 3200);
    };
    const request = async (url, options = {}) => {
        const response = await fetch(url, {
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...(options.headers || {}),
            },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.success === false)
            throw new Error(data.message || "Có lỗi xảy ra. Vui lòng thử lại.");
        return data;
    };
    const statusBadge = (status) =>
        status === "HOAT_DONG"
            ? '<span class="catalog-status status-active">Đang hoạt động</span>'
            : '<span class="catalog-status status-inactive">Ngừng hoạt động</span>';

    let myUnit = null;
    async function loadUnitOptions(selected = "") {
        const { units, my_unit } = await request("/api/hocphan/options/units");
        myUnit = my_unit ?? null;
        $("courseUnitHint").textContent = units.length
            ? "Danh sách đơn vị do quản trị viên quản lý. Mặc định là đơn vị của tài khoản bạn."
            : "Chưa có đơn vị nào. Hãy nhờ quản trị viên thêm đơn vị ở trang Quản trị → Đơn vị.";
        const options =
            '<option value="">Chưa phân công đơn vị</option>' +
            units
                .map(
                    (unit) =>
                        `<option value="${unit.ma_don_vi}">${unit.loai_don_vi === "BO_MON" ? "↳ " : ""}${escapeHtml(unit.ten_don_vi)}${unit.ten_khoa ? ` — ${escapeHtml(unit.ten_khoa)}` : ""}</option>`,
                )
                .join("");
        $("courseUnit").innerHTML = options;
        $("courseUnitFilter").innerHTML =
            '<option value="">Tất cả đơn vị</option>' +
            units
                .map(
                    (unit) =>
                        `<option value="${unit.ma_don_vi}">${escapeHtml(unit.ten_don_vi)}</option>`,
                )
                .join("");
        $("courseUnit").value = selected || "";
    }
    async function loadStats() {
        const { stats } = await request("/api/hocphan/stats");
        $("totalCourses").textContent = Number(
            stats.tong_so || 0,
        ).toLocaleString("vi-VN");
        $("activeCourses").textContent = Number(
            stats.dang_hoat_dong || 0,
        ).toLocaleString("vi-VN");
        $("inactiveCourses").textContent = Number(
            stats.ngung_hoat_dong || 0,
        ).toLocaleString("vi-VN");
        $("courseQuestionCount").textContent = Number(
            stats.tong_cau_hoi || 0,
        ).toLocaleString("vi-VN");
    }
    async function loadCourses() {
        const params = new URLSearchParams({
            keyword: $("courseKeyword").value.trim(),
            ma_don_vi: $("courseUnitFilter").value,
            trang_thai: $("courseStatusFilter").value,
        });
        const data = await request(`/api/hocphan?${params}`);
        courses = data.courses;
        renderCourses();
        await loadStats();
    }
    // Màu cố định theo mã học phần để mỗi ô luôn giữ cùng một tông
    const toneOf = (code = "") =>
        ([...String(code)].reduce((sum, ch) => sum + ch.charCodeAt(0), 0) % 6) +
        1;
    const monogramOf = (name = "", code = "") => {
        const words = String(name)
            .trim()
            .split(/\s+/)
            .filter((word) => /^[\p{L}\p{N}]/u.test(word));
        const letters = words
            .slice(0, 2)
            .map((word) => word[0])
            .join("");
        return (letters || String(code).slice(0, 2)).toUpperCase();
    };
    const VIEW_KEY = "examgen.courseView";
    let view = "grid";
    try {
        view = localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid";
    } catch {}

    function applyView() {
        $("courseGrid").hidden = view !== "grid";
        document.querySelector(".course-table-panel").hidden = view !== "list";
        document
            .querySelectorAll(".view-toggle button")
            .forEach((button) =>
                button.setAttribute(
                    "aria-pressed",
                    String(button.dataset.view === view),
                ),
            );
    }

    const hasFilter = () =>
        Boolean(
            $("courseKeyword").value.trim() ||
            $("courseUnitFilter").value ||
            $("courseStatusFilter").value,
        );

    function renderCards() {
        if (!courses.length) {
            $("courseGrid").innerHTML = hasFilter()
                ? '<div class="course-empty"><i class="bi bi-search"></i>Không có học phần nào khớp điều kiện tìm kiếm.</div>'
                : `<div class="course-empty course-welcome">
                    <i class="bi bi-journal-plus"></i>
                    <strong>Bạn chưa được phân công học phần nào</strong>
                    <span>Quản trị viên chưa phân công học phần nào cho bạn. Khi được phân công, bạn xem ngân hàng câu hỏi, sinh đề thi kết thúc học phần từ ma trận của khoa hoặc tự lập ma trận thi giữa kỳ.</span>
                </div>`;
            return;
        }
        $("courseGrid").innerHTML = courses
            .map((course, index) => {
                const active = course.trang_thai === "HOAT_DONG";
                return `<article class="course-card tone-${toneOf(course.ma_hoc_phan_code)}${active ? "" : " is-inactive"}" data-id="${course.ma_hoc_phan}" title="Bấm để xem chi tiết học phần" style="animation-delay:${Math.min(index, 12) * 40}ms">
          <div class="course-cover">
            <span class="course-avatar" aria-hidden="true">${escapeHtml(monogramOf(course.ten_hoc_phan, course.ma_hoc_phan_code))}</span>
            <span class="course-code" title="${escapeHtml(course.ma_hoc_phan_code)}">${escapeHtml(course.ma_hoc_phan_code)}</span>
            <span class="course-state">${active ? "Hoạt động" : "Tạm ngừng"}</span>
          </div>
          <div class="course-body">
            <h3 title="${escapeHtml(course.ten_hoc_phan)}">${escapeHtml(course.ten_hoc_phan)}</h3>
            ${course.ten_don_vi ? `<div class="course-unit"><i class="bi bi-building"></i>${escapeHtml(course.ten_don_vi)}</div>` : '<div class="course-unit is-empty"><i class="bi bi-building"></i>Chưa phân công đơn vị</div>'}
            <p class="course-desc${course.mo_ta ? "" : " is-empty"}">${escapeHtml(course.mo_ta || "Chưa có mô tả")}</p>
          </div>
          <div class="course-foot">
            <span class="course-count"><i class="bi bi-patch-question"></i><strong>${Number(course.so_cau_hoi || 0).toLocaleString("vi-VN")}</strong> câu hỏi</span>
            <div class="course-actions">
              <button type="button" class="course-open" data-action="detail" data-id="${course.ma_hoc_phan}" title="Xem chi tiết học phần"><i class="bi bi-info-circle"></i>Chi tiết</button>
              <button type="button" data-action="edit" data-id="${course.ma_hoc_phan}" title="Chỉnh sửa" aria-label="Chỉnh sửa ${escapeHtml(course.ten_hoc_phan)}"><i class="bi bi-pencil"></i></button>
              <button type="button" data-action="status" data-id="${course.ma_hoc_phan}" title="${active ? "Ngừng hoạt động" : "Kích hoạt"}" aria-label="${active ? "Ngừng hoạt động" : "Kích hoạt"}"><i class="bi ${active ? "bi-pause-circle" : "bi-play-circle"}"></i></button>
            </div>
          </div>
        </article>`;
            })
            .join("");
    }

    function renderCourses() {
        $("courseResultCount").textContent = `${courses.length} học phần`;
        $("courseTableSummary").textContent =
            `Hiển thị ${courses.length} học phần phù hợp`;
        renderCards();
        if (!courses.length) {
            $("courseTableBody").innerHTML = hasFilter()
                ? '<tr><td colspan="6" class="table-placeholder"><i class="bi bi-inbox fs-4 d-block mb-2"></i>Không có học phần nào khớp điều kiện tìm kiếm.</td></tr>'
                : '<tr><td colspan="6" class="table-placeholder"><i class="bi bi-journal-plus fs-4 d-block mb-2"></i>Bạn chưa có học phần nào. Bấm "Thêm học phần" để tạo học phần được phân công.</td></tr>';
            return;
        }
        $("courseTableBody").innerHTML = courses
            .map(
                (course) => `<tr>
          <td><span class="catalog-code">${escapeHtml(course.ma_hoc_phan_code)}</span></td>
          <td><div class="catalog-main-cell"><span class="catalog-row-icon"><i class="bi bi-journal-bookmark"></i></span><div><strong>${escapeHtml(course.ten_hoc_phan)}</strong><small>${escapeHtml(course.mo_ta || "Chưa có mô tả")}</small></div></div></td>
          <td>${course.ten_don_vi ? `<span class="fw-semibold text-dark">${escapeHtml(course.ten_don_vi)}</span>` : '<span class="text-muted">Chưa phân công</span>'}</td>
          <td><strong class="text-dark">${Number(course.so_cau_hoi || 0)}</strong> câu</td>
          <td>${statusBadge(course.trang_thai)}</td>
          <td class="text-end"><button class="catalog-action" title="Chi tiết" data-action="detail" data-id="${course.ma_hoc_phan}"><i class="bi bi-info-circle"></i></button><button class="catalog-action" title="Chỉnh sửa" data-action="edit" data-id="${course.ma_hoc_phan}"><i class="bi bi-pencil"></i></button><button class="catalog-action" title="${course.trang_thai === "HOAT_DONG" ? "Ngừng hoạt động" : "Kích hoạt"}" data-action="status" data-id="${course.ma_hoc_phan}"><i class="bi ${course.trang_thai === "HOAT_DONG" ? "bi-pause-circle" : "bi-play-circle"}"></i></button></td>
        </tr>`,
            )
            .join("");
    }

    // Mở phần "Chương và chuẩn đầu ra" với học phần được chọn
    async function openAcademic(id) {
        const select = $("academicCourseSelect");
        if (!select) return;
        const value = String(id);
        const has = () =>
            [...select.options].some((option) => option.value === value);
        if (!has()) await window.reloadAcademicCourses?.();
        if (!has()) {
            showAlert(
                "Chỉ quản lý chương cho học phần đang hoạt động.",
                "error",
            );
            return;
        }
        if (select.tomselect) {
            select.tomselect.setValue(value);
        } else {
            select.value = value;
            select.dispatchEvent(new Event("change"));
        }
        const section = $("academicCatalog");
        section.scrollIntoView({ behavior: "smooth", block: "start" });
        section.classList.add("is-highlight");
        setTimeout(() => section.classList.remove("is-highlight"), 1600);
    }

    /* Chi tiết học phần: trang riêng /hocphan-chitiet.html?id= */
    async function openDetail(id) {
        location.href = `/hocphan-chitiet.html?id=${encodeURIComponent(id)}`;
    }

    async function openCreate() {
        $("courseForm").reset();
        $("courseId").value = "";
        $("courseModalTitle").textContent = "Thêm học phần mới";
        $("courseFormError").textContent = "";
        $("courseCode").readOnly = false;
        await loadUnitOptions();
        // Học phần mới mặc định thuộc đơn vị của giảng viên (vẫn đổi được)
        if (myUnit) $("courseUnit").value = String(myUnit);
        modal.show();
    }
    async function openEdit(id) {
        const course = courses.find(
            (item) => Number(item.ma_hoc_phan) === Number(id),
        );
        if (!course) return;
        $("courseId").value = course.ma_hoc_phan;
        $("courseCode").value = course.ma_hoc_phan_code;
        $("courseName").value = course.ten_hoc_phan;
        $("courseDescription").value = course.mo_ta || "";
        $("courseStatus").value = course.trang_thai;
        $("courseModalTitle").textContent = "Cập nhật học phần";
        $("courseFormError").textContent = "";
        $("courseCode").readOnly = false;
        await loadUnitOptions(course.ma_don_vi);
        modal.show();
    }

    $("addCourseBtn").addEventListener("click", () =>
        openCreate().catch((error) => showAlert(error.message, "error")),
    );
    $("refreshCourses").addEventListener("click", () =>
        loadCourses().catch((error) => showAlert(error.message, "error")),
    );
    ["courseKeyword", "courseUnitFilter", "courseStatusFilter"].forEach((id) =>
        $(id).addEventListener(
            id === "courseKeyword" ? "input" : "change",
            () =>
                loadCourses().catch((error) =>
                    showAlert(error.message, "error"),
                ),
        ),
    );
    async function handleCourseAction(event) {
        const button = event.target.closest("button[data-action]");
        if (!button || button.disabled) return;
        if (button.dataset.action === "create")
            return openCreate().catch((error) =>
                showAlert(error.message, "error"),
            );
        const id = Number(button.dataset.id);
        try {
            if (button.dataset.action === "open") return await openAcademic(id);
            if (button.dataset.action === "detail") return await openDetail(id);
            if (button.dataset.action === "edit") return await openEdit(id);
            const course = courses.find(
                (item) => Number(item.ma_hoc_phan) === id,
            );
            if (!course) return;
            const nextStatus =
                course.trang_thai === "HOAT_DONG"
                    ? "NGUNG_HOAT_DONG"
                    : "HOAT_DONG";
            if (
                !await QMDialog.confirm(
                    `${nextStatus === "HOAT_DONG" ? "Kích hoạt" : "Ngừng"} học phần "${course.ten_hoc_phan}"?`,
                )
            )
                return;
            const data = await request(`/api/hocphan/${id}/status`, {
                method: "PATCH",
                body: JSON.stringify({ trang_thai: nextStatus }),
            });
            showAlert(data.message);
            await loadCourses();
            await window.reloadAcademicCourses?.();
        } catch (error) {
            showAlert(error.message, "error");
        }
    }
    $("courseTableBody").addEventListener("click", handleCourseAction);
    $("courseGrid").addEventListener("click", (event) => {
        if (event.target.closest("button, a")) return handleCourseAction(event);
        // Bấm vào bất kỳ chỗ nào trên thẻ: mở chi tiết học phần
        const card = event.target.closest(".course-card[data-id]");
        if (card) openDetail(Number(card.dataset.id)).catch((error) => showAlert(error.message, "error"));
    });
    document.querySelectorAll(".view-toggle button").forEach((button) =>
        button.addEventListener("click", () => {
            view = button.dataset.view;
            try {
                localStorage.setItem(VIEW_KEY, view);
            } catch {}
            applyView();
        }),
    );
    applyView();
    $("courseForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        const id = $("courseId").value;
        const body = {
            ma_hoc_phan_code: $("courseCode").value.trim().toUpperCase(),
            ten_hoc_phan: $("courseName").value.trim(),
            ma_don_vi: $("courseUnit").value || null,
            mo_ta: $("courseDescription").value.trim(),
            trang_thai: $("courseStatus").value,
        };
        const button = $("saveCourseBtn");
        button.disabled = true;
        button.textContent = "Đang lưu...";
        $("courseFormError").textContent = "";
        try {
            const data = await request(
                id ? `/api/hocphan/${id}` : "/api/hocphan",
                { method: id ? "PUT" : "POST", body: JSON.stringify(body) },
            );
            modal.hide();
            showAlert(data.message);
            await loadCourses();
            await window.reloadAcademicCourses?.();
        } catch (error) {
            $("courseFormError").textContent = error.message;
        } finally {
            button.disabled = false;
            button.textContent = "Lưu học phần";
        }
    });
    Promise.all([loadUnitOptions(), loadCourses()]).catch((error) => {
        $("courseGrid").innerHTML =
            `<div class="course-empty"><i class="bi bi-exclamation-triangle"></i>${escapeHtml(error.message)}</div>`;
        $("courseTableBody").innerHTML =
            `<tr><td colspan="6" class="table-placeholder">${escapeHtml(error.message)}</td></tr>`;
        showAlert(error.message, "error");
    });
})();
