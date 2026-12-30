/* ---------------------------------------------------------------------
   Phiên đăng nhập dùng chung cho mọi trang
   - Hết phiên (API trả 401) -> về trang đăng nhập
   - Phải đổi mật khẩu lần đầu -> về trang đổi mật khẩu
   --------------------------------------------------------------------- */
(() => {
    const nativeFetch = window.fetch.bind(window);
    let redirecting = false;
    window.fetch = async (...args) => {
        const response = await nativeFetch(...args);
        const url = String(args[0]?.url || args[0] || "");
        if (
            !redirecting &&
            url.includes("/api/") &&
            !url.includes("/api/auth/") &&
            (response.status === 401 || response.status === 403)
        ) {
            const data = await response.clone().json().catch(() => ({}));
            if (data.code === "UNAUTHENTICATED") {
                redirecting = true;
                location.href = `/login.html?expired=1&next=${encodeURIComponent(location.pathname + location.search)}`;
            } else if (data.code === "MUST_CHANGE_PASSWORD") {
                redirecting = true;
                location.href = "/doi-mat-khau.html?first=1";
            }
        }
        return response;
    };
    window.examgenSession = nativeFetch("/api/auth/me", { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d?.user || null)
        .catch(() => null);
})();

const initialsOf = (name = "") =>
    name
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(-2)
        .map((w) => w[0])
        .join("")
        .toUpperCase() || "?";

/* Điền tên, vai trò, menu tài khoản vào thanh điều hướng / sidebar */
async function fillUserUi() {
    const user = await window.examgenSession;
    if (!user) return;
    document.querySelectorAll("[data-user-name]").forEach((el) => (el.textContent = user.ho_ten));
    document.querySelectorAll("[data-user-role]").forEach((el) => (el.textContent = user.ten_vai_tro));
    document.querySelectorAll("[data-user-email]").forEach((el) => (el.textContent = user.email));
    document.querySelectorAll("[data-user-initials]").forEach((el) => (el.textContent = initialsOf(user.ho_ten)));
    document.querySelectorAll("[data-user-first-name]").forEach((el) => {
        el.textContent = user.ho_ten.trim().split(/\s+/).pop();
    });
    document.querySelectorAll("[data-admin-only]").forEach((el) => {
        el.hidden = user.vai_tro !== "ADMIN";
    });
    document.querySelectorAll("[data-action=logout]").forEach((btn) =>
        btn.addEventListener("click", async (event) => {
            event.preventDefault();
            await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
            location.href = "/login.html?logout=1";
        }),
    );
}

document.addEventListener("DOMContentLoaded", async () => {
    // <body data-layout="lms">   : giảng viên — thanh điều hướng ngang kiểu LMS
    // <body data-layout="admin"> : quản trị — sidebar
    const isLms = document.body.dataset.layout === "lms";
    const isAdmin = document.body.dataset.layout === "admin";

    const components = isLms
        ? [
              { id: "header-container", url: "/components/topnav.html" },
              { id: "footer-container", url: "/components/footer.html" },
          ]
        : isAdmin
        ? [
              { id: "sidebar-container", url: "/components/admin-sidebar.html" },
              { id: "header-container", url: "/components/admin-header.html" },
          ]
        : [
              { id: "sidebar-container", url: "/components/sidebar.html" },
              { id: "header-container", url: "/components/header.html" },
              { id: "footer-container", url: "/components/footer.html" },
          ];

    // Nạp các thành phần dùng chung
    for (const component of components) {
        const container = document.getElementById(component.id);

        if (!container) continue;

        try {
            const response = await fetch(component.url);

            if (!response.ok) {
                throw new Error(`Không tải được ${component.url}`);
            }

            container.innerHTML = await response.text();
        } catch (error) {
            console.error(error);
        }
    }

    if (isAdmin) {
        const name = document.getElementById("admPageName");
        if (name) name.textContent = document.body.dataset.pageTitle || "";
    }

    await fillUserUi();

    // Đánh dấu menu tương ứng với trang hiện tại
    // Trang con (VD: chi tiết học phần) đánh dấu menu cha qua <body data-nav-path="/hocphan.html">
    const currentPath = document.body.dataset.navPath || window.location.pathname
        .replace(/\/index\.html$/, "/");

    document
        .querySelectorAll(".side-nav .nav-link, .lms-links .lms-link, .adm-nav a")
        .forEach((link) => {
            const active = link.getAttribute("href") === currentPath;
            link.classList.toggle("active", active);
            if (active) link.setAttribute("aria-current", "page");
        });

    const menuToggle = document.getElementById("menuToggle");

    if (isLms) {
        // Mở/đóng menu ngang trên màn hình nhỏ
        const links = document.getElementById("lmsLinks");
        menuToggle?.addEventListener("click", () => {
            const open = links?.classList.toggle("open");
            menuToggle.setAttribute("aria-expanded", String(Boolean(open)));
        });
        document.addEventListener("click", (event) => {
            if (
                links?.classList.contains("open") &&
                !event.target.closest("#lmsLinks, #menuToggle")
            ) {
                links.classList.remove("open");
                menuToggle?.setAttribute("aria-expanded", "false");
            }
        });
    } else {
        // Mở/đóng sidebar trên màn hình nhỏ
        menuToggle?.addEventListener("click", () => {
            const sidebar = document.getElementById("sidebar");
            const open = sidebar?.classList.toggle("open");
            menuToggle.setAttribute("aria-expanded", String(Boolean(open)));
            document.body.classList.toggle("adm-sidebar-open", Boolean(open));
        });
        document.addEventListener("click", (event) => {
            const sidebar = document.getElementById("sidebar");
            if (
                sidebar?.classList.contains("open") &&
                !event.target.closest("#sidebar, #menuToggle")
            ) {
                sidebar.classList.remove("open");
                document.body.classList.remove("adm-sidebar-open");
            }
        });
    }

    // Mục lục: nút nổi bên trái, ghim được trên màn hình rộng
    if (isLms) buildToc();

    document.dispatchEvent(new CustomEvent("layout-ready"));
});



// ---------------------------------------------------------------------
// Mục lục (giảng viên): các khu vực trên trang + các trang trong hệ thống
// Màn hình rộng: bấm "Mục lục" để ghim / bỏ ghim bên trái (nhớ lựa chọn).
// Màn hình hẹp: trượt ra đè lên nội dung, bấm nền mờ hoặc Esc để đóng.
// ---------------------------------------------------------------------
const lmsEscape = (value = "") =>
    String(value).replace(
        /[&<>"']/g,
        (char) =>
            ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char],
    );

function renderTocBody() {
    const body = document.getElementById("lmsTocBody");
    if (!body) return;
    const pageLinks = [...document.querySelectorAll(".lms-links .lms-link")];
    body.innerHTML = pageLinks
            .map(
                (link) =>
                    `<a class="lms-drawer-item${link.classList.contains("active") ? " is-current" : ""}" href="${link.getAttribute("href")}">${link.querySelector("i")?.outerHTML || ""}${lmsEscape(link.textContent.trim())}</a>`,
            )
            .join("");
}

function buildToc() {
    document.body.insertAdjacentHTML(
        "beforeend",
        `<button type="button" class="lms-float lms-float-left" data-drawer="lmsToc" aria-controls="lmsToc" aria-expanded="false" title="Mục lục">
            <i class="bi bi-list-ul"></i><span>Mục lục</span>
        </button>
        <div class="lms-backdrop" id="lmsBackdrop"></div>
        <aside class="lms-drawer left" id="lmsToc" aria-label="Mục lục" tabindex="-1">
            <div class="lms-drawer-head">
                <h2><i class="bi bi-list-ul"></i> Mục lục</h2>
                <button type="button" data-close aria-label="Đóng"><i class="bi bi-x-lg"></i></button>
            </div>
            <div class="lms-drawer-body" id="lmsTocBody"></div>
        </aside>`,
    );
    renderTocBody();
    // Nội dung trang nạp sau (bảng, thẻ...) -> cập nhật lại phần "Trên trang này"
    window.addEventListener("load", () => setTimeout(renderTocBody, 300));

    const backdrop = document.getElementById("lmsBackdrop");
    const toc = document.getElementById("lmsToc");
    const button = document.querySelector('.lms-float[data-drawer="lmsToc"]');
    const wide = window.matchMedia("(min-width: 1100px)");
    const DOCK_KEY = "examgen.tocDocked";

    const saveDock = (value) => {
        try {
            localStorage.setItem(DOCK_KEY, value ? "1" : "0");
        } catch {}
    };
    const readDock = () => {
        try {
            return localStorage.getItem(DOCK_KEY) === "1";
        } catch {
            return false;
        }
    };
    const isDocked = () => document.body.classList.contains("lms-toc-docked");
    const dock = () => {
        toc.classList.add("open");
        document.body.classList.add("lms-toc-docked");
        button.setAttribute("aria-expanded", "true");
        saveDock(true);
    };
    const undock = (remember = true) => {
        toc.classList.remove("open");
        document.body.classList.remove("lms-toc-docked");
        button.setAttribute("aria-expanded", "false");
        if (remember) saveDock(false);
    };
    const close = () => {
        if (isDocked()) return;
        toc.classList.remove("open");
        backdrop.classList.remove("show");
        button.setAttribute("aria-expanded", "false");
    };

    button.addEventListener("click", () => {
        renderTocBody();
        if (wide.matches) {
            if (isDocked()) undock();
            else dock();
            return;
        }
        toc.classList.add("open");
        backdrop.classList.add("show");
        button.setAttribute("aria-expanded", "true");
        toc.focus();
    });
    backdrop.addEventListener("click", close);
    toc.querySelector("[data-close]").addEventListener("click", () => {
        if (isDocked()) undock();
        else close();
    });
    document.addEventListener("keydown", (event) => {
        if (event.key === "Escape" && backdrop.classList.contains("show")) close();
    });
    wide.addEventListener("change", (event) => {
        if (!event.matches && isDocked()) undock(false);
        else if (event.matches && readDock()) dock();
    });
    if (wide.matches && readDock()) {
        document.body.classList.add("lms-no-anim");
        dock();
        requestAnimationFrame(() =>
            requestAnimationFrame(() => document.body.classList.remove("lms-no-anim")),
        );
    }

    document.getElementById("lmsTocBody").addEventListener("click", (event) => {
        const link = event.target.closest("[data-scroll]");
        if (!link) return;
        event.preventDefault();
        close();
        document
            .getElementById(link.getAttribute("href").slice(1))
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
}

/* ---------------------------------------------------------------------
   Hộp thoại dùng chung (QMDialog)
   - QMDialog.confirm(text, { title, ok, cancel, danger, html }) -> Promise<boolean>
     Thay cho window.confirm, cùng kiểu với hộp hỏi lại của trang Ma trận đề.
   - Tự hỏi lại khi người dùng đóng một hộp thoại (modal) có dữ liệu đang nhập
     mà chưa lưu: Ở lại / Đóng không lưu / Lưu và đóng.
     Modal không cần hỏi thì thêm thuộc tính data-qm-noguard.
     Trang tải dữ liệu vào modal sau khi mở thì gọi QMDialog.snapshot(modalEl).
   --------------------------------------------------------------------- */
(() => {
    if (window.QMDialog) return;

    const css = `
        .qm-dlg { position: fixed; inset: 0; z-index: 2000; display: grid; place-items: center; padding: 20px;
            background: rgba(15, 40, 36, 0.4); animation: qmDlgIn 0.15s ease; }
        .qm-dlg-card { width: min(440px, 100%); padding: 22px 22px 18px; border-radius: 16px; background: #fff;
            box-shadow: 0 18px 50px rgba(15, 40, 36, 0.28); text-align: center; animation: qmDlgPop 0.15s ease; }
        .qm-dlg-icon { display: inline-grid; place-items: center; width: 44px; height: 44px; border-radius: 50%;
            background: #fff4e0; color: #b26a00; font-size: 22px; margin-bottom: 10px; }
        .qm-dlg.is-danger .qm-dlg-icon { background: #fdecea; color: #b42318; }
        .qm-dlg-card h6 { font-size: 17px; font-weight: 700; margin: 0 0 6px; color: #12312d; }
        .qm-dlg-card p { margin: 0 0 16px; color: #5b6f6b; font-size: 14.5px; }
        .qm-dlg-card p:empty { display: none; }
        .qm-dlg-actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin-top: 4px; }
        .qm-dlg-actions button { min-height: 40px; padding: 0 16px; border-radius: 10px; font-weight: 600; font-size: 14px;
            border: 1px solid #d6e6e2; background: #fff; color: #2b4a46; transition: background-color .15s, transform .08s; }
        .qm-dlg-actions button:hover { background: #e3f3ef; }
        .qm-dlg-actions button:active { transform: scale(0.96); }
        .qm-dlg-actions button:focus-visible { outline: 3px solid #f08a6c; outline-offset: 2px; }
        .qm-dlg-actions .qm-ok { background: #0f766e; border-color: #0f766e; color: #fff; }
        .qm-dlg-actions .qm-ok:hover { background: #0b5f58; }
        .qm-dlg-actions .qm-ok.is-danger { background: #c2410c; border-color: #c2410c; }
        .qm-dlg-actions .qm-ok.is-danger:hover { background: #9a3412; }
        .qm-dlg-actions .qm-discard { color: #b42318; }
        @keyframes qmDlgIn { from { opacity: 0; } to { opacity: 1; } }
        @keyframes qmDlgPop { from { transform: scale(0.96); } to { transform: none; } }`;
    const style = document.createElement("style");
    style.textContent = css;
    document.head.appendChild(style);

    const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
    const DANGER = /^(xo[áa]|xóa|ngừng|gỡ|khoá|khóa|bỏ|thu hồi)/i;

    /* Hộp hỏi nhiều lựa chọn; trả về key của nút được bấm, hoặc "cancel" khi bấm ra ngoài / Esc */
    function ask({ title, text = "", html = "", icon = "bi-question-lg", danger = false, buttons }) {
        return new Promise((resolve) => {
            const box = document.createElement("div");
            box.className = `qm-dlg${danger ? " is-danger" : ""}`;
            box.setAttribute("role", "alertdialog");
            box.setAttribute("aria-modal", "true");
            box.innerHTML = `<div class="qm-dlg-card">
                    <span class="qm-dlg-icon"><i class="bi ${icon}"></i></span>
                    <h6>${esc(title)}</h6>
                    <p>${html || esc(text)}</p>
                    <div class="qm-dlg-actions">${buttons
                        .map((b) => `<button type="button" class="${b.cls || ""}" data-key="${b.key}">${b.label}</button>`)
                        .join("")}</div>
                </div>`;
            const prevFocus = document.activeElement;
            const done = (key) => {
                document.removeEventListener("keydown", onKey, true);
                box.remove();
                prevFocus?.focus?.({ preventScroll: true });
                resolve(key);
            };
            const onKey = (e) => {
                if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    done("cancel");
                }
            };
            box.addEventListener("click", (e) => {
                const btn = e.target.closest("button[data-key]");
                if (btn) done(btn.dataset.key);
                else if (e.target === box) done("cancel");
            });
            document.addEventListener("keydown", onKey, true);
            // Đặt trong modal đang mở (nếu có) để không bị bẫy focus của Bootstrap giành lại
            (document.querySelector(".modal.show") || document.body).appendChild(box);
            const focusBtn = box.querySelector(".qm-ok") || box.querySelector("button");
            focusBtn?.focus();
        });
    }

    // Nút đồng ý lấy đúng động từ của câu hỏi: "Xoá ma trận…?" -> "Xoá"
    const VERB = /^(Duyệt và lưu|Kích hoạt lại|Kích hoạt|Ngừng sử dụng|Ngừng dùng|Ngừng|Xoá|Xóa|Gỡ|Khoá|Khóa|Mở khoá|Áp dụng|Thu hồi|Nhập|Bỏ|Lưu trữ|Khôi phục|Cấp)/i;
    const verbOf = (text) => (String(text).trim().match(VERB) || [, "Đồng ý"])[1];

    /* Thay window.confirm: câu hỏi ngắn làm tiêu đề, nút đỏ khi là thao tác xoá / ngừng */
    async function confirm(text, opts = {}) {
        const danger = opts.danger ?? DANGER.test(String(opts.title || text).trim());
        const key = await ask({
            title: opts.title || text,
            text: opts.title ? text : "",
            html: opts.html || "",
            icon: danger ? "bi-exclamation-lg" : "bi-question-lg",
            danger,
            buttons: [
                { key: "cancel", label: opts.cancel || "Huỷ" },
                { key: "ok", label: esc(opts.ok || verbOf(text)), cls: `qm-ok${danger ? " is-danger" : ""}` },
            ],
        });
        return key === "ok";
    }

    /* ---------- Hỏi lại khi đóng modal có dữ liệu chưa lưu ---------- */
    const FIELDS = "input:not([type=hidden]):not([type=search]):not([data-qm-ignore]), select:not([data-qm-ignore]), textarea:not([data-qm-ignore])";
    function serialize(modal) {
        return [...modal.querySelectorAll(FIELDS)]
            .map((f) => {
                if (f.type === "checkbox" || f.type === "radio") return f.checked ? "1" : "0";
                if (f.type === "file") return [...(f.files || [])].map((x) => x.name).join("|");
                return f.value;
            })
            .join("\u0001");
    }
    const snapshots = new WeakMap();
    const touched = new WeakSet(); // chỉ tính là "chưa lưu" khi người dùng thật sự gõ / chọn
    const snapshot = (modal) => {
        if (!modal) return;
        snapshots.set(modal, serialize(modal));
        touched.delete(modal);
    };
    const isDirty = (modal) =>
        touched.has(modal) && snapshots.has(modal) && snapshots.get(modal) !== serialize(modal);
    document.addEventListener(
        "drop",
        (e) => {
            const modal = e.target.closest?.(".modal");
            if (e.isTrusted && guarded(modal)) touched.add(modal);
        },
        true,
    );
    ["input", "change"].forEach((type) =>
        document.addEventListener(
            type,
            (e) => {
                if (!e.isTrusted) return;
                const modal = e.target.closest?.(".modal");
                if (guarded(modal) && e.target.matches?.(FIELDS)) touched.add(modal);
            },
            true,
        ),
    );
    const guarded = (modal) => modal?.classList?.contains("modal") && !modal.hasAttribute("data-qm-noguard");

    // Chụp dữ liệu ban đầu khi modal mở xong
    document.addEventListener("shown.bs.modal", (e) => guarded(e.target) && snapshot(e.target));

    // Chỉ hỏi khi NGƯỜI DÙNG đóng (nút Đóng/Huỷ/X, bấm ra ngoài, phím Esc); trang tự đóng sau khi lưu thì không hỏi
    // Đăng ký trên window ở pha capture để chạy TRƯỚC trình xử lý đóng của Bootstrap (gắn capture trên document)
    let userClosing = null;
    window.addEventListener(
        "click",
        (e) => {
            const modal = e.target.closest?.(".modal");
            if (!guarded(modal)) return;
            if (e.target === modal || e.target.closest("[data-bs-dismiss='modal']")) userClosing = modal;
        },
        true,
    );
    window.addEventListener(
        "keydown",
        (e) => {
            if (e.key !== "Escape" || document.querySelector(".qm-dlg")) return;
            const modal = document.querySelector(".modal.show");
            if (guarded(modal)) userClosing = modal;
        },
        true,
    );
    const allowClose = new WeakSet();
    document.addEventListener("hide.bs.modal", async (e) => {
        const modal = e.target;
        const byUser = userClosing === modal;
        userClosing = null;
        if (!guarded(modal) || !byUser || allowClose.has(modal) || !isDirty(modal)) {
            allowClose.delete(modal);
            return;
        }
        e.preventDefault();
        const save = [...modal.querySelectorAll(".modal-footer [type=submit], .modal-footer .btn-primary, .modal-footer .adm-btn-primary, .modal-footer .catalog-primary")]
            .filter((b) => !b.disabled && !b.classList.contains("d-none") && b.offsetParent !== null)
            .pop();
        const key = await ask({
            title: save ? "Lưu thay đổi trước khi đóng?" : "Đóng mà không lưu?",
            text: save ? "Dữ liệu bạn vừa nhập chưa được lưu." : "Dữ liệu bạn vừa nhập sẽ bị bỏ.",
            buttons: [
                { key: "stay", label: "Ở lại" },
                { key: "discard", label: "Đóng không lưu", cls: "qm-discard" },
                ...(save ? [{ key: "save", label: '<i class="bi bi-check2"></i> Lưu và đóng', cls: "qm-ok" }] : []),
            ],
        });
        const instance = window.bootstrap?.Modal.getInstance(modal);
        if (key === "discard") {
            allowClose.add(modal);
            instance?.hide();
        } else if (key === "save") {
            save.click(); // trang tự đóng modal khi lưu thành công
        }
    });

    window.QMDialog = { confirm, ask, snapshot, isDirty };
})();
