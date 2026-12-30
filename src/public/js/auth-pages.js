/* auth-pages.js — Trang đăng nhập và đổi mật khẩu */
(() => {
    const $ = (id) => document.getElementById(id);
    const params = new URLSearchParams(location.search);

    function showAlert(message, type = "error") {
        const box = $("alert");
        if (!box) return;
        const icon = type === "error" ? "bi-exclamation-circle" : "bi-info-circle";
        box.className = `auth-alert show ${type}`;
        box.innerHTML = `<i class="bi ${icon}" aria-hidden="true"></i><span></span>`;
        box.querySelector("span").textContent = message;
    }
    const hideAlert = () => $("alert")?.classList.remove("show");

    async function post(url, body) {
        const response = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body || {}),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.success === false) {
            throw new Error(data.message || "Có lỗi xảy ra. Vui lòng thử lại.");
        }
        return data;
    }

    function busy(button, on, label) {
        if (!button) return;
        if (on) {
            button.dataset.label = button.innerHTML;
            button.disabled = true;
            button.innerHTML = `<i class="bi bi-hourglass-split"></i> ${label}`;
        } else {
            button.disabled = false;
            button.innerHTML = button.dataset.label || button.innerHTML;
        }
    }

    // Nút hiện / ẩn mật khẩu
    document.querySelectorAll("[data-toggle]").forEach((btn) => {
        btn.addEventListener("click", () => {
            const input = $(btn.dataset.toggle);
            const show = input.type === "password";
            input.type = show ? "text" : "password";
            btn.setAttribute("aria-label", show ? "Ẩn mật khẩu" : "Hiện mật khẩu");
            btn.querySelector("i").className = `bi ${show ? "bi-eye-slash" : "bi-eye"}`;
        });
    });

    /* Chỉ cho phép chuyển tới đường dẫn nội bộ */
    const safeNext = (value) =>
        value && value.startsWith("/") && !value.startsWith("//") && !value.startsWith("/login")
            ? value
            : null;

    /* ---------------- Đăng nhập ---------------- */
    const loginForm = $("loginForm");
    if (loginForm) {
        if (params.has("expired"))
            showAlert("Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.", "info");
        if (params.has("logout")) showAlert("Bạn đã đăng xuất.", "info");

        loginForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            hideAlert();
            const username = $("username");
            const password = $("password");
            [username, password].forEach((i) => i.removeAttribute("aria-invalid"));
            if (!username.value.trim() || !password.value) {
                if (!username.value.trim()) username.setAttribute("aria-invalid", "true");
                if (!password.value) password.setAttribute("aria-invalid", "true");
                showAlert("Vui lòng nhập tên đăng nhập và mật khẩu.");
                (username.value.trim() ? password : username).focus();
                return;
            }
            const button = $("submitBtn");
            busy(button, true, "Đang đăng nhập…");
            try {
                const data = await post("/api/auth/login", {
                    username: username.value.trim(),
                    password: password.value,
                    remember: $("remember").checked,
                });
                const next = safeNext(params.get("next"));
                // Quản trị viên không vào trang giảng viên qua ?next= của trang quản trị và ngược lại
                const toAdmin = next?.startsWith("/admin");
                const allowed =
                    next &&
                    !data.user.doi_mat_khau &&
                    (data.user.vai_tro === "ADMIN" ? toAdmin : !toAdmin);
                location.href = allowed ? next : data.redirect;
            } catch (err) {
                busy(button, false);
                showAlert(err.message);
                password.value = "";
                password.setAttribute("aria-invalid", "true");
                password.focus();
            }
        });
    }

    /* ---------------- Đổi mật khẩu ---------------- */
    const changeForm = $("changeForm");
    if (changeForm) {
        const first = params.has("first");
        let home = "/";
        fetch("/api/auth/me")
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
                if (!d?.user) return (location.href = "/login.html?expired=1");
                home = d.home || "/";
                if (first || d.user.doi_mat_khau) {
                    $("eyebrowText").textContent = "Lần đăng nhập đầu tiên";
                    $("pageTitle").textContent = "Đặt mật khẩu của bạn";
                    $("pageLead").textContent = `Xin chào ${d.user.ho_ten}! Tài khoản được quản trị viên cấp nên bạn cần đổi mật khẩu trước khi sử dụng.`;
                    $("currentLabel").textContent = "Mật khẩu được cấp";
                    $("backBtn").hidden = true;
                }
            });

        const rules = {
            len: (p) => p.length >= 8,
            letter: (p) => /[A-Za-z]/.test(p),
            digit: (p) => /\d/.test(p),
        };
        $("newPassword").addEventListener("input", (e) => {
            const p = e.target.value;
            let score = 0;
            Object.entries(rules).forEach(([key, test]) => {
                const ok = test(p);
                document.querySelector(`[data-rule="${key}"]`).classList.toggle("ok", ok);
                if (ok) score += 1;
            });
            if (score === 3 && (p.length >= 12 || /[^A-Za-z0-9]/.test(p))) score = 4;
            $("pwMeter").dataset.level = p ? String(Math.max(1, score)) : "0";
        });

        $("backBtn").addEventListener("click", () => {
            if (history.length > 1) history.back();
            else location.href = home;
        });
        $("logoutLink").addEventListener("click", async (event) => {
            event.preventDefault();
            await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
            location.href = "/login.html?logout=1";
        });

        changeForm.addEventListener("submit", async (event) => {
            event.preventDefault();
            hideAlert();
            const current = $("currentPassword").value;
            const next = $("newPassword").value;
            const confirm = $("confirmPassword").value;
            if (!current || !next) return showAlert("Vui lòng nhập đủ mật khẩu hiện tại và mật khẩu mới.");
            if (!Object.values(rules).every((test) => test(next)))
                return showAlert("Mật khẩu mới cần ít nhất 8 ký tự, có cả chữ và số.");
            if (next !== confirm) {
                $("confirmPassword").setAttribute("aria-invalid", "true");
                return showAlert("Mật khẩu nhập lại chưa khớp.");
            }
            const button = $("submitBtn");
            busy(button, true, "Đang lưu…");
            try {
                const data = await post("/api/auth/change-password", {
                    currentPassword: current,
                    newPassword: next,
                });
                showAlert(`${data.message} Đang chuyển trang…`, "info");
                setTimeout(() => (location.href = data.redirect || home), 900);
            } catch (err) {
                busy(button, false);
                showAlert(err.message);
            }
        });
    }
})();
