/* admin-users.js — Trang Tài khoản người dùng (quản trị) */
(() => {
    const { esc, request, toast, timeAgo, fmtDateTime, initials, showCredentials } = window.Adm;
    const $ = (id) => document.getElementById(id);
    const params = new URLSearchParams(location.search);
    const state = { users: [], units: [], me: null };

    const userModal = new bootstrap.Modal($("userModal"));
    const bulkModal = new bootstrap.Modal($("bulkModal"));
    const confirmModal = new bootstrap.Modal($("confirmModal"));

    const STATUS = {
        HOAT_DONG: ["st-on", "Hoạt động"],
        BI_KHOA: ["st-lock", "Bị khoá"],
        NGUNG_HOAT_DONG: ["st-off", "Ngừng hoạt động"],
    };

    function showError(boxId, err) {
        const box = $(boxId);
        const list = (err.errors || []).filter((e) => e !== err.message);
        box.innerHTML = `${esc(err.message)}${list.length ? `<ul>${list.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : ""}`;
        box.classList.add("show");
    }
    const hideError = (boxId) => $(boxId).classList.remove("show");

    function busy(button, on) {
        button.disabled = on;
        button.setAttribute("aria-busy", String(on));
    }

    /* ---------------- Danh mục đơn vị ---------------- */
    async function loadUnits() {
        const { units } = await request("/api/admin/options/units");
        state.units = units;
        const options = units
            .map(
                (u) =>
                    `<option value="${u.ma_don_vi}">${u.loai_don_vi === "BO_MON" ? "↳ " : ""}${esc(u.ten_don_vi)}${u.ten_khoa ? ` — ${esc(u.ten_khoa)}` : ""}</option>`,
            )
            .join("");
        $("fUnit").innerHTML = `<option value="">Chưa phân đơn vị</option>${options}`;
        $("bulkUnit").innerHTML = `<option value="">Chưa phân đơn vị</option>${options}`;
        $("unitFilter").innerHTML = `<option value="">Tất cả đơn vị</option>${units
            .map((u) => `<option value="${u.ma_don_vi}">${esc(u.ten_don_vi)}</option>`)
            .join("")}`;
    }

    /* ---------------- Danh sách ---------------- */
    async function loadUsers() {
        const query = new URLSearchParams({
            keyword: $("keyword").value.trim(),
            vai_tro: $("roleFilter").value,
            trang_thai: $("statusFilter").value,
            ma_don_vi: $("unitFilter").value,
        });
        try {
            const { users } = await request(`/api/admin/users?${query}`);
            state.users = users;
            render();
        } catch (err) {
            $("userRows").innerHTML = `<tr><td colspan="7" class="adm-empty"><i class="bi bi-exclamation-triangle"></i>${esc(err.message)}</td></tr>`;
        }
    }

    function render() {
        const users = state.users;
        const me = state.me?.ma_nguoi_dung;
        $("userCount").textContent = `${users.length} tài khoản`;
        const lecturers = users.filter((u) => u.vai_tro === "GIANG_VIEN").length;
        const pending = users.filter((u) => u.doi_mat_khau).length;
        $("userSummary").textContent = `${lecturers} giảng viên · ${users.length - lecturers} quản trị viên · ${pending} chưa đổi mật khẩu`;

        if (!users.length) {
            $("userRows").innerHTML =
                '<tr><td colspan="7" class="adm-empty"><i class="bi bi-person-x"></i>Không có tài khoản nào khớp bộ lọc.</td></tr>';
            return;
        }
        $("userRows").innerHTML = users
            .map((u) => {
                const [stClass, stLabel] = STATUS[u.trang_thai] || ["st-off", u.trang_thai];
                const self = u.ma_nguoi_dung === me;
                const locked = u.trang_thai !== "HOAT_DONG";
                return `<tr>
                    <td>
                        <div class="adm-person">
                            <span class="adm-avatar ${u.vai_tro === "ADMIN" ? "is-admin" : ""}" aria-hidden="true">${esc(initials(u.ho_ten))}</span>
                            <span><strong>${esc(u.ho_ten)}${self ? ' <span class="adm-badge role-admin" style="padding:1px 8px">Bạn</span>' : ""}</strong><small>${esc(u.email)}</small></span>
                        </div>
                    </td>
                    <td class="adm-mono">${esc(u.ten_dang_nhap)}</td>
                    <td><span class="adm-badge ${u.vai_tro === "ADMIN" ? "role-admin" : "role-gv"}">${esc(u.ten_vai_tro)}</span></td>
                    <td>${u.ten_don_vi ? esc(u.ten_don_vi) : '<span style="color:var(--ng-muted)">Chưa phân</span>'}</td>
                    <td>
                        <span class="adm-badge ${stClass}">${stLabel}</span>
                        ${u.doi_mat_khau ? '<div class="mt-1"><span class="adm-badge warn">Chưa đổi mật khẩu</span></div>' : ""}
                    </td>
                    <td title="${esc(fmtDateTime(u.lan_dang_nhap_cuoi))}">${esc(timeAgo(u.lan_dang_nhap_cuoi))}</td>
                    <td>
                        <div class="adm-actions">
                            <button class="adm-act" type="button" data-action="edit" data-id="${u.ma_nguoi_dung}" title="Sửa thông tin" aria-label="Sửa ${esc(u.ho_ten)}"><i class="bi bi-pencil"></i></button>
                            <button class="adm-act" type="button" data-action="reset" data-id="${u.ma_nguoi_dung}" ${self ? "disabled" : ""} title="Cấp lại mật khẩu" aria-label="Cấp lại mật khẩu cho ${esc(u.ho_ten)}"><i class="bi bi-key"></i></button>
                            ${
                                locked
                                    ? `<button class="adm-act" type="button" data-action="unlock" data-id="${u.ma_nguoi_dung}" title="Mở khoá" aria-label="Mở khoá ${esc(u.ho_ten)}"><i class="bi bi-unlock"></i></button>`
                                    : `<button class="adm-act danger" type="button" data-action="lock" data-id="${u.ma_nguoi_dung}" ${self ? "disabled" : ""} title="Khoá tài khoản" aria-label="Khoá ${esc(u.ho_ten)}"><i class="bi bi-lock"></i></button>`
                            }
                        </div>
                    </td>
                </tr>`;
            })
            .join("");
    }

    /* ---------------- Tạo / sửa ---------------- */
    function openUser(user = null) {
        $("userForm").reset();
        hideError("userError");
        $("userId").value = user?.ma_nguoi_dung || "";
        $("userModalTitle").textContent = user ? "Sửa tài khoản" : "Cấp tài khoản mới";
        $("userModalSub").textContent = user
            ? `Tạo lúc ${fmtDateTime(user.ngay_tao)}${user.nguoi_cap ? ` bởi ${user.nguoi_cap}` : ""}.`
            : "Hệ thống tạo mật khẩu tạm để bạn gửi cho giảng viên.";
        $("userSave").querySelector("span").textContent = user ? "Lưu thay đổi" : "Tạo và cấp mật khẩu";
        $("fUsername").placeholder = user ? "" : "Để trống: tự lấy theo email";
        if (user) {
            $("fName").value = user.ho_ten;
            $("fEmail").value = user.email;
            $("fUsername").value = user.ten_dang_nhap;
            $("fUnit").value = user.ma_don_vi || "";
            document.querySelector(`input[name="vai_tro"][value="${user.vai_tro}"]`).checked = true;
        }
        userModal.show();
        setTimeout(() => $("fName").focus(), 300);
    }

    $("userForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        hideError("userError");
        const id = $("userId").value;
        const body = {
            ho_ten: $("fName").value.trim(),
            email: $("fEmail").value.trim(),
            ten_dang_nhap: $("fUsername").value.trim(),
            vai_tro: document.querySelector('input[name="vai_tro"]:checked').value,
            ma_don_vi: $("fUnit").value || null,
        };
        if (!body.ho_ten || !body.email) {
            return showError("userError", { message: "Vui lòng nhập họ tên và email." });
        }
        if (id && !body.ten_dang_nhap) {
            return showError("userError", { message: "Tên đăng nhập không được để trống." });
        }
        const button = $("userSave");
        busy(button, true);
        try {
            const data = await request(id ? `/api/admin/users/${id}` : "/api/admin/users", {
                method: id ? "PUT" : "POST",
                body: JSON.stringify(body),
            });
            userModal.hide();
            await loadUsers();
            if (data.credentials) {
                showCredentials([data.credentials], `Tài khoản của ${data.credentials.ho_ten} đã sẵn sàng.`);
            } else {
                toast(data.message);
            }
        } catch (err) {
            showError("userError", err);
        } finally {
            busy(button, false);
        }
    });

    /* ---------------- Tạo hàng loạt ---------------- */
    function parseBulk(textValue) {
        return textValue
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => {
                const parts = line.split(/[,;\t]/).map((p) => p.trim().replace(/^"|"$/g, ""));
                const email = parts.find((p) => p.includes("@")) || "";
                const name = parts.find((p) => p && !p.includes("@")) || "";
                return { ho_ten: name, email };
            })
            // Bỏ dòng tiêu đề nếu có
            .filter((r) => !/^h(ọ|o)\s*(và\s*)?t(ê|e)n$/i.test(r.ho_ten) || r.email);
    }
    function updateBulkPreview() {
        const rows = parseBulk($("bulkText").value);
        const bad = rows.filter((r) => !r.ho_ten || !r.email).length;
        $("bulkPreview").textContent = rows.length
            ? `${rows.length} dòng${bad ? ` · ${bad} dòng thiếu họ tên hoặc email` : " hợp lệ về định dạng"}.`
            : "Chưa có dòng nào.";
    }
    $("bulkText").addEventListener("input", updateBulkPreview);
    $("bulkFile").addEventListener("change", async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        const textValue = (await file.text()).replace(/^﻿/, "");
        $("bulkText").value = textValue
            .split(/\r?\n/)
            .filter((line) => line.trim() && !/^(\s*"?h(ọ|o)\s*(và\s*)?t(ê|e)n)/i.test(line))
            .join("\n");
        updateBulkPreview();
    });
    $("bulkForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        hideError("bulkError");
        const rows = parseBulk($("bulkText").value);
        if (!rows.length) return showError("bulkError", { message: "Danh sách đang trống." });
        const button = $("bulkSave");
        busy(button, true);
        try {
            const data = await request("/api/admin/users/bulk", {
                method: "POST",
                body: JSON.stringify({ rows, ma_don_vi: $("bulkUnit").value || null }),
            });
            bulkModal.hide();
            $("bulkText").value = "";
            $("bulkFile").value = "";
            updateBulkPreview();
            await loadUsers();
            showCredentials(data.credentials, data.message);
        } catch (err) {
            showError("bulkError", err);
        } finally {
            busy(button, false);
        }
    });

    /* ---------------- Khoá / mở khoá / cấp lại mật khẩu ---------------- */
    function ask(title, html, okLabel, danger) {
        // Hộp thoại chung (cùng kiểu mọi trang)
        if (window.QMDialog) return QMDialog.confirm(title, { html, ok: okLabel, danger: Boolean(danger) });
        return new Promise((resolve) => {
            $("confirmTitle").textContent = title;
            $("confirmBody").innerHTML = html;
            const ok = $("confirmOk");
            ok.textContent = okLabel;
            ok.className = `adm-btn ${danger ? "adm-btn-danger" : "adm-btn-primary"}`;
            let answered = false;
            ok.onclick = () => {
                answered = true;
                confirmModal.hide();
                resolve(true);
            };
            $("confirmModal").addEventListener(
                "hidden.bs.modal",
                () => !answered && resolve(false),
                { once: true },
            );
            confirmModal.show();
        });
    }

    $("userRows").addEventListener("click", async (event) => {
        const btn = event.target.closest("button[data-action]");
        if (!btn || btn.disabled) return;
        const user = state.users.find((u) => u.ma_nguoi_dung === Number(btn.dataset.id));
        if (!user) return;
        const who = `<b>${esc(user.ho_ten)}</b> (${esc(user.ten_dang_nhap)})`;
        try {
            if (btn.dataset.action === "edit") return openUser(user);
            if (btn.dataset.action === "reset") {
                if (!(await ask("Cấp lại mật khẩu", `Cấp mật khẩu mới cho ${who}?`, "Cấp mật khẩu mới"))) return;
                const data = await request(`/api/admin/users/${user.ma_nguoi_dung}/reset-password`, { method: "POST" });
                await loadUsers();
                return showCredentials([data.credentials], data.message);
            }
            const lock = btn.dataset.action === "lock";
            if (lock && !(await ask("Khoá tài khoản", `Khoá tài khoản ${who}?`, "Khoá tài khoản", true))) return;
            const data = await request(`/api/admin/users/${user.ma_nguoi_dung}/status`, {
                method: "PATCH",
                body: JSON.stringify({ trang_thai: lock ? "BI_KHOA" : "HOAT_DONG" }),
            });
            toast(data.message);
            await loadUsers();
        } catch (err) {
            toast(err.message, "error");
        }
    });

    /* ---------------- Gắn sự kiện + khởi tạo ---------------- */
    $("createBtn").addEventListener("click", () => openUser());
    $("bulkBtn").addEventListener("click", () => {
        hideError("bulkError");
        bulkModal.show();
        setTimeout(() => $("bulkText").focus(), 300);
    });
    $("refreshBtn").addEventListener("click", loadUsers);
    let searchTimer;
    $("keyword").addEventListener("input", () => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(loadUsers, 250);
    });
    ["roleFilter", "statusFilter", "unitFilter"].forEach((id) => $(id).addEventListener("change", loadUsers));

    (async () => {
        state.me = await window.examgenSession;
        if (params.get("vai_tro")) $("roleFilter").value = params.get("vai_tro");
        if (params.get("trang_thai")) $("statusFilter").value = params.get("trang_thai");
        try {
            await loadUnits();
            if (params.get("ma_don_vi")) $("unitFilter").value = params.get("ma_don_vi");
        } catch (err) {
            toast(err.message, "error");
        }
        await loadUsers();
        if (params.has("new")) openUser();
        if (params.has("bulk")) $("bulkBtn").click();
    })();
})();
