/* admin-units.js — Trang Đơn vị (quản trị), dùng API /api/donvi */
(() => {
    const { esc, request, toast } = window.Adm;
    const $ = (id) => document.getElementById(id);
    const params = new URLSearchParams(location.search);
    const modal = new bootstrap.Modal($("unitModal"));
    let units = [];
    let faculties = [];

    const fmt = (n) => Number(n || 0).toLocaleString("vi-VN");
    const typeOf = () => document.querySelector('input[name="loai"]:checked').value;

    async function loadStats() {
        const { stats } = await request("/api/donvi/stats");
        $("stTotal").textContent = fmt(stats.tong_so);
        $("stFaculty").textContent = fmt(stats.so_khoa);
        $("stDept").textContent = fmt(stats.so_bo_mon);
        $("stOff").textContent = fmt(Number(stats.tong_so || 0) - Number(stats.dang_hoat_dong || 0));
    }

    async function loadParents(keepId = null) {
        const { parents } = await request("/api/donvi/options/parents");
        faculties = parents;
        // Khi sửa bộ môn có khoa đã ngừng hoạt động, vẫn giữ khoa đó trong danh sách
        const extra =
            keepId && !parents.some((p) => Number(p.ma_don_vi) === Number(keepId))
                ? units.filter((u) => Number(u.ma_don_vi) === Number(keepId))
                : [];
        $("fParent").innerHTML =
            '<option value="">Chọn khoa</option>' +
            [...parents, ...extra]
                .map((p) => `<option value="${p.ma_don_vi}">${esc(p.ten_don_vi)}</option>`)
                .join("");
    }

    async function loadUnits() {
        const query = new URLSearchParams({
            keyword: $("keyword").value.trim(),
            loai: $("typeFilter").value,
            trang_thai: $("statusFilter").value,
        });
        try {
            const data = await request(`/api/donvi?${query}`);
            units = data.units.map((u) => ({
                ...u,
                so_hoc_phan: Number(u.so_hoc_phan || 0),
                so_giang_vien: Number(u.so_giang_vien || 0),
                so_don_vi_con: Number(u.so_don_vi_con || 0),
            }));
            render();
            await loadStats();
        } catch (err) {
            $("unitRows").innerHTML = `<tr><td colspan="7" class="adm-empty"><i class="bi bi-exclamation-triangle"></i>${esc(err.message)}</td></tr>`;
        }
    }

    /* Khoa trước, các bộ môn của khoa nằm ngay bên dưới */
    function ordered() {
        const ids = new Set(units.map((u) => Number(u.ma_don_vi)));
        const out = [];
        units
            .filter((u) => u.loai_don_vi === "KHOA")
            .forEach((k) => {
                out.push({ ...k, depth: 0 });
                units
                    .filter((b) => Number(b.ma_don_vi_cap_tren) === Number(k.ma_don_vi))
                    .forEach((b) => out.push({ ...b, depth: 1 }));
            });
        units
            .filter((u) => u.loai_don_vi !== "KHOA" && !ids.has(Number(u.ma_don_vi_cap_tren)))
            .forEach((b) => out.push({ ...b, depth: 0 }));
        return out;
    }

    function render() {
        const list = ordered();
        $("unitCount").textContent = `${units.length} đơn vị`;
        const lecturers = units.reduce((s, u) => s + u.so_giang_vien, 0);
        const courses = units.reduce((s, u) => s + u.so_hoc_phan, 0);
        $("unitSummary").textContent = `${fmt(lecturers)} giảng viên · ${fmt(courses)} học phần được gán đơn vị`;
        if (!list.length) {
            $("unitRows").innerHTML =
                '<tr><td colspan="7" class="adm-empty"><i class="bi bi-diagram-3"></i>Không có đơn vị nào khớp bộ lọc.</td></tr>';
            return;
        }
        $("unitRows").innerHTML = list
            .map((u) => {
                const active = u.trang_thai === "HOAT_DONG";
                const faculty = u.loai_don_vi === "KHOA";
                return `<tr>
                    <td>
                        <div class="adm-person" style="${u.depth ? "padding-left:34px" : ""}">
                            <span class="adm-avatar ${faculty ? "is-admin" : ""}" aria-hidden="true"><i class="bi ${faculty ? "bi-building" : "bi-people"}"></i></span>
                            <span><strong>${esc(u.ten_don_vi)}</strong><small>Mã đơn vị: ${esc(u.ma_don_vi)}${faculty && u.so_don_vi_con ? ` · ${u.so_don_vi_con} bộ môn` : ""}</small></span>
                        </div>
                    </td>
                    <td><span class="adm-badge ${faculty ? "role-admin" : "role-gv"}">${faculty ? "Khoa" : "Bộ môn"}</span></td>
                    <td>${u.ten_don_vi_cap_tren ? esc(u.ten_don_vi_cap_tren) : '<span style="color:var(--ng-muted)">—</span>'}</td>
                    <td class="text-end">${u.so_giang_vien ? `<a href="/admin/taikhoan.html?ma_don_vi=${u.ma_don_vi}" title="Xem giảng viên của đơn vị"><strong>${fmt(u.so_giang_vien)}</strong></a>` : "0"}</td>
                    <td class="text-end"><strong>${fmt(u.so_hoc_phan)}</strong></td>
                    <td><span class="adm-badge ${active ? "st-on" : "st-off"}">${active ? "Hoạt động" : "Ngừng hoạt động"}</span></td>
                    <td>
                        <div class="adm-actions">
                            <button class="adm-act" type="button" data-action="edit" data-id="${u.ma_don_vi}" title="Sửa" aria-label="Sửa ${esc(u.ten_don_vi)}"><i class="bi bi-pencil"></i></button>
                            <button class="adm-act ${active ? "danger" : ""}" type="button" data-action="status" data-id="${u.ma_don_vi}" title="${active ? "Ngừng hoạt động" : "Kích hoạt lại"}" aria-label="${active ? "Ngừng hoạt động" : "Kích hoạt lại"} ${esc(u.ten_don_vi)}"><i class="bi ${active ? "bi-pause-circle" : "bi-play-circle"}"></i></button>
                        </div>
                    </td>
                </tr>`;
            })
            .join("");
    }

    function syncParentField() {
        const dept = typeOf() === "BO_MON";
        $("parentField").hidden = !dept;
        $("fName").placeholder = dept ? "Bộ môn Công nghệ phần mềm" : "Khoa Công nghệ thông tin";
    }
    document.querySelectorAll('input[name="loai"]').forEach((r) => r.addEventListener("change", syncParentField));

    async function openUnit(unit = null) {
        $("unitForm").reset();
        $("unitError").classList.remove("show");
        $("unitId").value = unit?.ma_don_vi || "";
        $("unitModalTitle").textContent = unit ? "Sửa đơn vị" : "Thêm đơn vị";
        try {
            await loadParents(unit?.ma_don_vi_cap_tren);
        } catch (err) {
            return toast(err.message, "error");
        }
        if (unit) {
            $("fName").value = unit.ten_don_vi;
            document.querySelector(`input[name="loai"][value="${unit.loai_don_vi}"]`).checked = true;
            $("fParent").value = unit.ma_don_vi_cap_tren || "";
            $("fStatus").value = unit.trang_thai;
        }
        if (!faculties.length && !unit) {
            document.querySelector('input[name="loai"][value="KHOA"]').checked = true;
        }
        syncParentField();
        modal.show();
        setTimeout(() => $("fName").focus(), 300);
    }

    $("unitForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        const box = $("unitError");
        box.classList.remove("show");
        const id = $("unitId").value;
        const type = typeOf();
        const body = {
            ten_don_vi: $("fName").value.trim(),
            loai_don_vi: type,
            ma_don_vi_cap_tren: type === "BO_MON" ? $("fParent").value || null : null,
            trang_thai: $("fStatus").value,
        };
        const show = (message) => {
            box.textContent = message;
            box.classList.add("show");
        };
        if (!body.ten_don_vi) return show("Vui lòng nhập tên đơn vị.");
        if (type === "BO_MON" && !body.ma_don_vi_cap_tren) return show("Vui lòng chọn khoa quản lý bộ môn.");
        const button = $("unitSave");
        button.disabled = true;
        try {
            const data = await request(id ? `/api/donvi/${id}` : "/api/donvi", {
                method: id ? "PUT" : "POST",
                body: JSON.stringify(body),
            });
            modal.hide();
            toast(data.message);
            await loadUnits();
        } catch (err) {
            show(err.message);
        } finally {
            button.disabled = false;
        }
    });

    $("unitRows").addEventListener("click", async (event) => {
        const btn = event.target.closest("button[data-action]");
        if (!btn) return;
        const unit = units.find((u) => Number(u.ma_don_vi) === Number(btn.dataset.id));
        if (!unit) return;
        if (btn.dataset.action === "edit") return openUnit(unit);
        const next = unit.trang_thai === "HOAT_DONG" ? "NGUNG_HOAT_DONG" : "HOAT_DONG";
        const warn =
            next === "NGUNG_HOAT_DONG"
                ? `Ngừng đơn vị "${unit.ten_don_vi}"?`
                : `Kích hoạt lại "${unit.ten_don_vi}"?`;
        if (!await QMDialog.confirm(warn)) return;
        try {
            const data = await request(`/api/donvi/${unit.ma_don_vi}/status`, {
                method: "PATCH",
                body: JSON.stringify({ trang_thai: next }),
            });
            toast(data.message);
            await loadUnits();
        } catch (err) {
            toast(err.message, "error");
        }
    });

    $("createBtn").addEventListener("click", () => openUnit());
    $("refreshBtn").addEventListener("click", loadUnits);
    let timer;
    $("keyword").addEventListener("input", () => {
        clearTimeout(timer);
        timer = setTimeout(loadUnits, 250);
    });
    ["typeFilter", "statusFilter"].forEach((id) => $(id).addEventListener("change", loadUnits));

    loadUnits().then(() => {
        if (params.has("new")) openUnit();
    });
})();
