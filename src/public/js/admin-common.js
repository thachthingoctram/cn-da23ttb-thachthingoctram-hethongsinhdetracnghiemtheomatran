/* admin-common.js — Hàm dùng chung cho các trang Quản trị */
window.Adm = (() => {
    const esc = (v = "") =>
        String(v ?? "").replace(
            /[&<>"']/g,
            (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[c],
        );

    async function request(url, options = {}) {
        const response = await fetch(url, {
            ...options,
            headers: { "Content-Type": "application/json", ...(options.headers || {}) },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || data.success === false) {
            const error = new Error(data.message || "Có lỗi xảy ra. Vui lòng thử lại.");
            error.errors = data.errors || [];
            throw error;
        }
        return data;
    }

    let toastTimer;
    function toast(message, type = "success") {
        let box = document.getElementById("admToast");
        if (!box) {
            box = document.createElement("div");
            box.id = "admToast";
            box.className = "adm-toast";
            box.setAttribute("role", "status");
            box.setAttribute("aria-live", "polite");
            document.body.appendChild(box);
        }
        box.className = `adm-toast show ${type === "error" ? "error" : ""}`;
        box.innerHTML = `<i class="bi ${type === "error" ? "bi-exclamation-circle" : "bi-check2-circle"}" aria-hidden="true"></i><span>${esc(message)}</span>`;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => box.classList.remove("show"), 3600);
    }

    const fmtDateTime = (v) =>
        v
            ? new Date(v).toLocaleString("vi-VN", {
                  hour: "2-digit",
                  minute: "2-digit",
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
              })
            : "—";

    function timeAgo(v) {
        if (!v) return "Chưa đăng nhập";
        const diff = (Date.now() - new Date(v).getTime()) / 1000;
        if (diff < 60) return "Vừa xong";
        if (diff < 3600) return `${Math.floor(diff / 60)} phút trước`;
        if (diff < 86400) return `${Math.floor(diff / 3600)} giờ trước`;
        if (diff < 86400 * 30) return `${Math.floor(diff / 86400)} ngày trước`;
        return new Date(v).toLocaleDateString("vi-VN");
    }

    const initials = (name = "") =>
        name.trim().split(/\s+/).filter(Boolean).slice(-2).map((w) => w[0]).join("").toUpperCase() || "?";

    /* ---------- Hộp "thông tin đăng nhập vừa cấp" ---------- */
    function ensureCredModal() {
        if (document.getElementById("credModal")) return;
        document.body.insertAdjacentHTML(
            "beforeend",
            `<div class="modal fade adm-modal" id="credModal" tabindex="-1" aria-labelledby="credTitle" aria-hidden="true">
              <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
                <div class="modal-content">
                  <div class="modal-header">
                    <div>
                      <small>Cấp tài khoản</small>
                      <h5 class="modal-title" id="credTitle">Thông tin đăng nhập</h5>
                      <p id="credSub"></p>
                    </div>
                    <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Đóng"></button>
                  </div>
                  <div class="modal-body">
                    <div class="adm-cred-note"><i class="bi bi-exclamation-triangle" aria-hidden="true"></i>
                      <div>Mật khẩu chỉ hiện <b>một lần</b> tại đây. Hãy sao chép hoặc tải file rồi gửi cho giảng viên.
                      Khi đăng nhập lần đầu, giảng viên sẽ được yêu cầu đổi mật khẩu.</div></div>
                    <div class="adm-table-wrap mb-3">
                      <table class="adm-table adm-cred-table">
                        <thead><tr><th>Họ tên</th><th>Tên đăng nhập</th><th>Mật khẩu tạm</th><th></th></tr></thead>
                        <tbody id="credRows"></tbody>
                      </table>
                    </div>
                    <label class="form-label fw-bold" for="credMsg" style="color:var(--ng-ink)">Nội dung gửi giảng viên</label>
                    <textarea class="adm-cred-msg" id="credMsg" readonly></textarea>
                  </div>
                  <div class="modal-footer">
                    <button type="button" class="adm-btn adm-btn-ghost" id="credDownload"><i class="bi bi-download"></i> Tải file CSV</button>
                    <button type="button" class="adm-btn adm-btn-soft" id="credCopy"><i class="bi bi-clipboard"></i> Sao chép nội dung</button>
                    <button type="button" class="adm-btn adm-btn-primary" data-bs-dismiss="modal">Đã gửi xong</button>
                  </div>
                </div>
              </div>
            </div>`,
        );
    }

    async function copyText(textValue) {
        try {
            await navigator.clipboard.writeText(textValue);
            return true;
        } catch {
            const area = document.createElement("textarea");
            area.value = textValue;
            area.setAttribute("readonly", "");
            area.style.position = "fixed";
            area.style.opacity = "0";
            document.body.appendChild(area);
            area.select();
            const ok = document.execCommand("copy");
            area.remove();
            return ok;
        }
    }

    function showCredentials(list, subtitle) {
        ensureCredModal();
        const loginUrl = `${location.origin}/login.html`;
        document.getElementById("credSub").textContent =
            subtitle || `${list.length} tài khoản vừa được cấp.`;
        document.getElementById("credRows").innerHTML = list
            .map(
                (c, i) => `<tr>
                    <td><strong style="color:var(--ng-ink)">${esc(c.ho_ten)}</strong><br><small style="color:var(--ng-muted)">${esc(c.email)}</small></td>
                    <td class="adm-mono">${esc(c.ten_dang_nhap)}</td>
                    <td><span class="adm-cred-pass adm-mono">${esc(c.mat_khau)}</span></td>
                    <td class="text-end"><button type="button" class="adm-act" data-copy="${i}" title="Sao chép" aria-label="Sao chép thông tin của ${esc(c.ho_ten)}"><i class="bi bi-clipboard"></i></button></td>
                </tr>`,
            )
            .join("");
        const one = (c) =>
            `Chào ${c.ho_ten},\nTài khoản QuizMatrix của bạn đã được tạo:\n- Địa chỉ: ${loginUrl}\n- Tên đăng nhập: ${c.ten_dang_nhap}\n- Mật khẩu tạm: ${c.mat_khau}\nBạn sẽ được yêu cầu đổi mật khẩu ở lần đăng nhập đầu tiên.`;
        document.getElementById("credMsg").value = list.map(one).join("\n\n");

        const rows = document.getElementById("credRows");
        rows.onclick = async (event) => {
            const btn = event.target.closest("[data-copy]");
            if (!btn) return;
            const ok = await copyText(one(list[Number(btn.dataset.copy)]));
            toast(ok ? "Đã sao chép thông tin đăng nhập." : "Không sao chép được.", ok ? "success" : "error");
        };
        document.getElementById("credCopy").onclick = async () => {
            const ok = await copyText(document.getElementById("credMsg").value);
            toast(ok ? "Đã sao chép toàn bộ nội dung." : "Không sao chép được.", ok ? "success" : "error");
        };
        document.getElementById("credDownload").onclick = () => {
            const cell = (v) => `"${String(v).replace(/"/g, '""')}"`;
            const csv =
                "\uFEFF" +
                [["Họ tên", "Email", "Tên đăng nhập", "Mật khẩu tạm", "Địa chỉ đăng nhập"]]
                    .concat(list.map((c) => [c.ho_ten, c.email, c.ten_dang_nhap, c.mat_khau, loginUrl]))
                    .map((r) => r.map(cell).join(","))
                    .join("\r\n");
            const link = document.createElement("a");
            link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
            link.download = `tai-khoan-quizmatrix-${new Date().toISOString().slice(0, 10)}.csv`;
            link.click();
            URL.revokeObjectURL(link.href);
        };
        bootstrap.Modal.getOrCreateInstance(document.getElementById("credModal")).show();
    }

    return { esc, request, toast, fmtDateTime, timeAgo, initials, showCredentials, copyText };
})();
