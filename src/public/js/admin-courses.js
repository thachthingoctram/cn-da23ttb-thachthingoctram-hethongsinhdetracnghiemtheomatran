/* admin-courses.js — Trang Học phần & phân công (quản trị), API /api/admin/hocphan */
(() => {
    const { esc, request, toast } = window.Adm;
    const $ = (id) => document.getElementById(id);
    const courseModal = new bootstrap.Modal($("courseModal"));
    const catalogModal = new bootstrap.Modal($("catalogModal"));
    const fmt = (n) => Number(n || 0).toLocaleString("vi-VN");
    let courses = [];
    let lecturers = [];
    let units = [];
    let editing = null;

    async function loadOptions() {
        const data = await request("/api/admin/hocphan/options");
        lecturers = data.lecturers || [];
        units = data.units || [];
        const lecOptions = lecturers
            .map((l) => `<option value="${l.ma_nguoi_dung}">${esc(l.ho_ten)} (${esc(l.ten_dang_nhap)})</option>`)
            .join("");
        $("lecturerFilter").innerHTML = `<option value="">Tất cả giảng viên</option>${lecOptions}`;
        $("fUnit").innerHTML =
            '<option value="">Không chọn</option>' +
            units
                .map(
                    (u) =>
                        `<option value="${u.ma_don_vi}">${esc(u.ten_don_vi)}${u.ten_khoa ? ` – ${esc(u.ten_khoa)}` : ""}</option>`,
                )
                .join("");
        const pre = new URLSearchParams(location.search).get("ma_giang_vien");
        if (pre) $("lecturerFilter").value = pre;
    }

    async function loadCourses() {
        const q = new URLSearchParams({
            keyword: $("keyword").value.trim(),
            ma_giang_vien: $("lecturerFilter").value,
            trang_thai: $("statusFilter").value,
        });
        try {
            const data = await request(`/api/admin/hocphan?${q}`);
            courses = data.courses || [];
            render();
        } catch (err) {
            $("courseRows").innerHTML = `<tr><td colspan="7" class="adm-empty"><i class="bi bi-exclamation-triangle"></i>${esc(err.message)}</td></tr>`;
        }
    }

    function render() {
        $("courseCount").textContent = `${courses.length} học phần`;
        const active = courses.filter((c) => c.trang_thai === "HOAT_DONG");
        $("stTotal").textContent = fmt(courses.length);
        $("stActive").textContent = `${fmt(active.length)} đang hoạt động`;
        $("stLecturers").textContent = fmt(new Set(courses.flatMap((c) => c.giang_vien_ids || [])).size);
        $("stWithMatrix").textContent = fmt(courses.filter((c) => c.so_ma_tran_ap_dung > 0).length);
        $("stNoMatrix").textContent = fmt(active.filter((c) => c.so_ma_tran_ap_dung === 0).length);
        $("courseSummary").textContent = `${fmt(courses.reduce((s, c) => s + c.so_cau_hoi, 0))} câu hỏi · ${fmt(
            courses.reduce((s, c) => s + c.so_de_thi, 0),
        )} đề thi`;

        if (!courses.length) {
            $("courseRows").innerHTML =
                '<tr><td colspan="7" class="adm-empty"><i class="bi bi-journal-bookmark"></i>Chưa có học phần nào khớp bộ lọc. Bấm "Thêm học phần" để tạo và phân công.</td></tr>';
            return;
        }
        $("courseRows").innerHTML = courses
            .map((c) => {
                const on = c.trang_thai === "HOAT_DONG";
                const matrix = c.so_ma_tran
                    ? `<a href="/admin/matran.html?courseId=${c.ma_hoc_phan}" title="Xem ma trận của học phần"><strong>${fmt(c.so_ma_tran_ap_dung)}</strong> / ${fmt(c.so_ma_tran)}</a><span class="adm-sub">áp dụng / tổng</span>`
                    : '<span class="adm-badge warn">Chưa có</span>';
                return `<tr>
                    <td>
                        <strong style="color:var(--ng-ink)">${esc(c.ma_hoc_phan_code)}</strong> ${esc(c.ten_hoc_phan)}
                        <span class="adm-sub">${c.ten_don_vi ? esc(c.ten_don_vi) : "Chưa chọn đơn vị"}</span>
                    </td>
                    <td>${
                        c.giang_vien
                            ? `<div class="adm-lec-chips">${String(c.giang_vien)
                                  .split(", ")
                                  .map((n) => `<span>${esc(n)}</span>`)
                                  .join("")}</div>`
                            : '<span class="adm-badge warn">Chưa phân công</span>'
                    }</td>
                    <td class="text-end">${fmt(c.so_chuong)} / ${fmt(c.so_cdr)}</td>
                    <td class="text-end"><strong>${fmt(c.so_cau_hoi)}</strong></td>
                    <td class="text-end">${matrix}</td>
                    <td><span class="adm-badge ${on ? "st-on" : "st-off"}">${on ? "Hoạt động" : "Ngừng hoạt động"}</span></td>
                    <td>
                        <div class="adm-actions">
                            <button class="adm-act" type="button" data-action="catalog" data-id="${c.ma_hoc_phan}" title="Xem chương và CĐR" aria-label="Xem chương và CĐR của ${esc(c.ma_hoc_phan_code)}"><i class="bi bi-diagram-3"></i></button>
                            <a class="adm-act" href="/admin/matran.html?import=${c.ma_hoc_phan}" title="Import ma trận" aria-label="Import ma trận cho ${esc(c.ma_hoc_phan_code)}"><i class="bi bi-upload"></i></a>
                            <button class="adm-act" type="button" data-action="edit" data-id="${c.ma_hoc_phan}" title="Sửa / đổi giảng viên" aria-label="Sửa ${esc(c.ma_hoc_phan_code)}"><i class="bi bi-pencil"></i></button>
                            <button class="adm-act ${on ? "danger" : ""}" type="button" data-action="status" data-id="${c.ma_hoc_phan}" title="${on ? "Ngừng hoạt động" : "Kích hoạt lại"}" aria-label="${on ? "Ngừng hoạt động" : "Kích hoạt lại"} ${esc(c.ma_hoc_phan_code)}"><i class="bi ${on ? "bi-pause-circle" : "bi-play-circle"}"></i></button>
                        </div>
                    </td>
                </tr>`;
            })
            .join("");
    }

    /* Danh sách giảng viên dạng ô tích: một học phần do nhiều giảng viên dạy */
    function renderLecturerPicks(selected) {
        const chosen = new Set(selected.map(Number));
        // Giảng viên đã phân công nhưng nay không còn hoạt động vẫn hiện để không mất thông tin
        const extra = editing
            ? (editing.giang_vien_ids || [])
                  .filter((id) => !lecturers.some((l) => Number(l.ma_nguoi_dung) === Number(id)))
                  .map((id, i) => ({
                      ma_nguoi_dung: id,
                      ho_ten: (String(editing.giang_vien || "").split(", ")[i] || "Giảng viên cũ") + " (không còn hoạt động)",
                      ten_dang_nhap: "",
                  }))
            : [];
        const list = [...lecturers, ...extra];
        $("fLecturers").innerHTML = list.length
            ? list
                  .map(
                      (l) => `<label data-name="${esc(`${l.ho_ten} ${l.ten_dang_nhap}`.toLowerCase())}">
                        <input type="checkbox" value="${l.ma_nguoi_dung}" ${chosen.has(Number(l.ma_nguoi_dung)) ? "checked" : ""} />
                        <span>${esc(l.ho_ten)}</span><small>${esc(l.ten_dang_nhap)}</small></label>`,
                  )
                  .join("")
            : '<div class="adm-empty py-3">Chưa có tài khoản giảng viên nào đang hoạt động.</div>';
        $("fLecturerSearch").value = "";
        updateLecturerHint();
    }

    const pickedLecturers = () =>
        [...document.querySelectorAll("#fLecturers input:checked")].map((i) => Number(i.value));

    function openCourse(course = null) {
        editing = course;
        $("courseForm").reset();
        $("courseError").textContent = "";
        $("courseId").value = course ? course.ma_hoc_phan : "";
        $("courseModalTitle").textContent = course ? `Sửa học phần ${course.ma_hoc_phan_code}` : "Thêm học phần";
        if (course) {
            $("fCode").value = course.ma_hoc_phan_code;
            $("fName").value = course.ten_hoc_phan;
            $("fDesc").value = course.mo_ta || "";
            $("fStatus").value = course.trang_thai;
            $("fUnit").value = course.ma_don_vi || "";
        }
        renderLecturerPicks(course ? course.giang_vien_ids || [] : []);
        courseModal.show();
        setTimeout(() => $("fCode").focus(), 300);
    }

    function updateLecturerHint() {
        const ids = pickedLecturers();
        $("fLecturerCount").textContent = `${ids.length} đã chọn`;
        $("lecturerHint").textContent = ids.length
            ? "Các giảng viên này cùng xem ngân hàng câu hỏi, sinh đề từ ma trận thi kết thúc học phần và tự lập ma trận giữa kỳ. Đề của ai người nấy quản lý."
            : "Chưa chọn giảng viên: học phần chưa hiện với giảng viên nào.";
        // Chọn sẵn đơn vị của giảng viên đầu tiên khi thêm mới
        if (!editing && !$("fUnit").value && ids.length) {
            const lec = lecturers.find((l) => Number(l.ma_nguoi_dung) === ids[0]);
            if (lec && lec.ma_don_vi && units.some((u) => Number(u.ma_don_vi) === Number(lec.ma_don_vi)))
                $("fUnit").value = lec.ma_don_vi;
        }
    }

    async function saveCourse(event) {
        event.preventDefault();
        const id = $("courseId").value;
        const body = {
            ma_hoc_phan_code: $("fCode").value.trim(),
            ten_hoc_phan: $("fName").value.trim(),
            giang_vien: pickedLecturers(),
            ma_don_vi: Number($("fUnit").value) || null,
            mo_ta: $("fDesc").value.trim(),
            trang_thai: $("fStatus").value,
        };
        if (!body.ma_hoc_phan_code || !body.ten_hoc_phan) {
            $("courseError").textContent = "Hãy nhập mã và tên học phần.";
            return;
        }
        $("courseSave").disabled = true;
        try {
            const data = await request(id ? `/api/admin/hocphan/${id}` : "/api/admin/hocphan", {
                method: id ? "PUT" : "POST",
                body: JSON.stringify(body),
            });
            courseModal.hide();
            toast(data.message);
            await loadCourses();
        } catch (err) {
            $("courseError").textContent = err.message;
        } finally {
            $("courseSave").disabled = false;
        }
    }

    async function toggleStatus(course) {
        const next = course.trang_thai === "HOAT_DONG" ? "NGUNG_HOAT_DONG" : "HOAT_DONG";
        if (
            next === "NGUNG_HOAT_DONG" &&
            !await QMDialog.confirm(`Ngừng học phần ${course.ma_hoc_phan_code}?`)
        )
            return;
        try {
            const data = await request(`/api/admin/hocphan/${course.ma_hoc_phan}/status`, {
                method: "PATCH",
                body: JSON.stringify({ trang_thai: next }),
            });
            toast(data.message);
            await loadCourses();
        } catch (err) {
            toast(err.message, "error");
        }
    }

    async function openCatalog(course) {
        $("catalogTitle").textContent = `${course.ma_hoc_phan_code} – ${course.ten_hoc_phan}`;
        $("catalogSub").textContent = course.giang_vien ? `Giảng viên giảng dạy: ${course.giang_vien}` : "";
        $("catalogImport").href = `/admin/matran.html?import=${course.ma_hoc_phan}`;
        $("catalogBody").innerHTML = '<div class="adm-empty">Đang tải…</div>';
        catalogModal.show();
        try {
            const d = await request(`/api/admin/hocphan/${course.ma_hoc_phan}/catalog`);
            const off = (s) => (s === "HOAT_DONG" ? "" : ' <span class="adm-badge st-off">Ngừng</span>');
            const outcomesOf = (code) =>
                d.links
                    .filter((l) => l.ma_chuong_code === code)
                    .map((l) => `<span class="adm-chip">${esc(l.ma_chuan_code)}</span>`)
                    .join(" ");
            $("catalogBody").innerHTML = d.chapters.length || d.outcomes.length
                ? `<h6 class="fw-bold" style="color:var(--ng-ink)">Chương (chủ đề)</h6>
                   <div class="adm-table-wrap mb-3"><table class="adm-table">
                     <thead><tr><th>Mã</th><th>Tên chương</th><th>CĐR liên kết</th><th class="text-end">Câu hỏi</th></tr></thead>
                     <tbody>${d.chapters
                         .map(
                             (c) =>
                                 `<tr><td class="adm-mono">${esc(c.ma_chuong_code)}</td><td>${esc(c.ten_chuong)}${off(c.trang_thai)}</td><td><div class="adm-dist">${outcomesOf(c.ma_chuong_code) || "—"}</div></td><td class="text-end">${fmt(c.so_cau_hoi)}</td></tr>`,
                         )
                         .join("") || '<tr><td colspan="4" class="adm-empty">Chưa có chương.</td></tr>'}</tbody>
                   </table></div>
                   <h6 class="fw-bold" style="color:var(--ng-ink)">Chuẩn đầu ra</h6>
                   <div class="adm-table-wrap"><table class="adm-table">
                     <thead><tr><th>Mã CĐR</th><th>Nội dung</th></tr></thead>
                     <tbody>${d.outcomes
                         .map((o) => `<tr><td class="adm-mono">${esc(o.ma_chuan_code)}</td><td>${esc(o.noi_dung_chuan_dau_ra)}${off(o.trang_thai)}</td></tr>`)
                         .join("") || '<tr><td colspan="2" class="adm-empty">Chưa có CĐR.</td></tr>'}</tbody>
                   </table></div>`
                : '<div class="adm-empty"><i class="bi bi-diagram-3"></i>Học phần chưa có chương / CĐR. Import ma trận đề để tạo danh mục.</div>';
        } catch (err) {
            $("catalogBody").innerHTML = `<div class="adm-empty"><i class="bi bi-exclamation-triangle"></i>${esc(err.message)}</div>`;
        }
    }

    $("createBtn").addEventListener("click", () => openCourse());
    $("courseForm").addEventListener("submit", saveCourse);
    $("fLecturers").addEventListener("change", updateLecturerHint);
    $("fLecturerSearch").addEventListener("input", () => {
        const q = $("fLecturerSearch").value.trim().toLowerCase();
        document.querySelectorAll("#fLecturers label").forEach((l) => {
            l.hidden = Boolean(q) && !l.dataset.name.includes(q);
        });
    });
    $("refreshBtn").addEventListener("click", loadCourses);
    let timer;
    $("keyword").addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(loadCourses, 250);
    });
    $("lecturerFilter").addEventListener("change", loadCourses);
    $("statusFilter").addEventListener("change", loadCourses);
    $("courseRows").addEventListener("click", (e) => {
        const btn = e.target.closest("button[data-action]");
        if (!btn) return;
        const course = courses.find((c) => String(c.ma_hoc_phan) === btn.dataset.id);
        if (!course) return;
        if (btn.dataset.action === "edit") openCourse(course);
        else if (btn.dataset.action === "status") toggleStatus(course);
        else if (btn.dataset.action === "catalog") openCatalog(course);
    });

    loadOptions()
        .catch((err) => toast(`Không tải được danh sách giảng viên: ${err.message}`, "error"))
        .finally(loadCourses);
})();
