/* admin-dashboard.js — Trang Tổng quan quản trị */
(() => {
    const { esc, request, timeAgo, initials, toast } = window.Adm;
    const $ = (id) => document.getElementById(id);
    const fmt = (n) => Number(n || 0).toLocaleString("vi-VN");

    const personRow = (u, right) => `<li>
            <span class="adm-avatar ${u.vai_tro === "ADMIN" ? "is-admin" : ""}" aria-hidden="true">${esc(initials(u.ho_ten))}</span>
            <span class="adm-list-text">
                <strong>${esc(u.ho_ten)}</strong>
                <small>${esc(u.ten_vai_tro)}${u.ten_don_vi ? ` · ${esc(u.ten_don_vi)}` : ""}</small>
            </span>
            ${right}
        </li>`;

    async function load() {
        try {
            const d = await request("/api/admin/stats");
            const s = d.stats;
            $("stLecturers").textContent = fmt(s.giang_vien);
            $("stAdmins").textContent = `${fmt(s.quan_tri)} quản trị viên`;
            $("stActive").textContent = fmt(s.hoat_dong);
            $("stActive7").textContent = `${fmt(s.dang_nhap_7_ngay)} đăng nhập trong 7 ngày`;
            $("stLocked").textContent = fmt(s.bi_khoa + s.ngung);
            $("stPending").textContent = fmt(s.chua_doi_mat_khau);
            $("stNever").textContent = `${fmt(s.chua_dang_nhap)} chưa từng đăng nhập`;

            $("recentLogins").innerHTML = d.recentLogins.length
                ? d.recentLogins.map((u) => personRow(u, `<time datetime="${esc(u.lan_dang_nhap_cuoi)}">${esc(timeAgo(u.lan_dang_nhap_cuoi))}</time>`)).join("")
                : '<li class="adm-empty"><i class="bi bi-clock"></i>Chưa có ai đăng nhập.</li>';

            $("recentAccounts").innerHTML = d.recentAccounts.length
                ? d.recentAccounts
                      .map((u) =>
                          personRow(
                              u,
                              u.doi_mat_khau
                                  ? '<span class="adm-badge warn">Chưa đổi mật khẩu</span>'
                                  : '<span class="adm-badge st-on">Đã kích hoạt</span>',
                          ),
                      )
                      .join("")
                : '<li class="adm-empty">Chưa có tài khoản.</li>';

            const max = Math.max(1, ...d.byUnit.map((r) => r.so_luong));
            $("byUnit").innerHTML = d.byUnit.length
                ? d.byUnit
                      .map(
                          (r) => `<div>
                            <div class="adm-bar-label"><span>${esc(r.ten_don_vi)}</span><span>${fmt(r.so_luong)} giảng viên</span></div>
                            <div class="adm-bar" role="presentation"><span style="width:${Math.round((r.so_luong / max) * 100)}%"></span></div>
                        </div>`,
                      )
                      .join("")
                : '<div class="adm-empty"><i class="bi bi-people"></i>Chưa có giảng viên nào.</div>';
            const c = d.content;
            $("contentSummary").textContent = `${fmt(c.hoc_phan)} học phần · ${fmt(c.cau_hoi)} câu hỏi · ${fmt(c.ma_tran)} ma trận · ${fmt(c.de_thi)} đề thi`;
        } catch (err) {
            toast(err.message, "error");
        }
    }
    load();
})();
