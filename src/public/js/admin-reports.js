/* admin-reports.js — Trang Thống kê (quản trị) */
(() => {
    const { esc, request, toast, timeAgo, initials } = window.Adm;
    const $ = (id) => document.getElementById(id);
    const fmt = (n) => Number(n || 0).toLocaleString("vi-VN");
    const LEVELS = { DE: "Dễ", TRUNG_BINH: "Trung bình", KHO: "Khó" };
    const TYPES = {
        NHIEU_LUA_CHON: "Nhiều lựa chọn",
        DUNG_SAI: "Đúng / Sai",
        GHEP_HOP: "Ghép hợp",
        DIEN_KHUYET: "Điền khuyết",
    };
    let data = null;

    function bars(target, labels, values, tones) {
        const total = Object.keys(labels).reduce((s, k) => s + (values[k] || 0), 0);
        if (!total) {
            $(target).innerHTML = '<div class="adm-empty"><i class="bi bi-inbox"></i>Chưa có câu hỏi hoạt động.</div>';
            return;
        }
        const max = Math.max(...Object.keys(labels).map((k) => values[k] || 0), 1);
        $(target).innerHTML = Object.entries(labels)
            .map(([key, label], i) => {
                const v = values[key] || 0;
                return `<div>
                    <div class="adm-bar-label"><span>${esc(label)}</span><span>${fmt(v)} · ${Math.round((v / total) * 100)}%</span></div>
                    <div class="adm-bar" role="presentation"><span class="${tones[i] || ""}" style="width:${Math.round((v / max) * 100)}%"></span></div>
                </div>`;
            })
            .join("");
    }

    function months(list) {
        // Đủ 6 tháng gần nhất, tháng không có đề = 0
        const now = new Date();
        const keys = [];
        for (let i = 5; i >= 0; i -= 1) {
            const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
            keys.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
        }
        const map = new Map(list.map((m) => [m.thang, m.so_de]));
        const max = Math.max(1, ...keys.map((k) => map.get(k) || 0));
        $("monthCols").innerHTML = keys
            .map((k) => {
                const v = map.get(k) || 0;
                const [y, m] = k.split("-");
                return `<div class="adm-col" title="Tháng ${Number(m)}/${y}: ${fmt(v)} đề">
                    <span class="adm-col-val">${fmt(v)}</span>
                    <span class="adm-col-bar"><span style="height:${Math.max(v ? 6 : 0, Math.round((v / max) * 100))}%"></span></span>
                    <span class="adm-col-label">T${Number(m)}</span>
                </div>`;
            })
            .join("");
    }

    function render() {
        const o = data.overview;
        $("ovCourses").textContent = fmt(o.hoc_phan);
        $("ovCoursesSub").textContent = `${fmt(o.hoc_phan_hoat_dong)} đang hoạt động`;
        $("ovQuestions").textContent = fmt(o.cau_hoi);
        $("ovQuestionsSub").textContent = `${fmt(o.cau_hoi_hoat_dong)} hoạt động · ${fmt(o.cau_hoi_cho_duyet)} chờ duyệt`;
        $("ovMatrices").textContent = fmt(o.ma_tran);
        $("ovMatricesSub").textContent = `${fmt(o.ma_tran_san_sang)} sẵn sàng · ${fmt(o.ma_tran_nhap)} bản nháp`;
        $("ovExams").textContent = fmt(o.de_thi);
        $("ovExamsSub").textContent = `${fmt(o.de_thi_da_duyet)} đã duyệt · ${fmt(o.de_thi_luu_tru)} lưu trữ`;

        bars("levelBars", LEVELS, data.questionsByLevel, ["", "tone-peach", "tone-pink"]);
        bars("typeBars", TYPES, data.questionsByType, ["", "tone-sky", "tone-lemon", "tone-peach"]);
        months(data.examsByMonth);

        $("lecturerNote").textContent = "Học phần, câu hỏi, ma trận và đề thi của từng giảng viên";
        $("lecturerRows").innerHTML = data.lecturers.length
            ? data.lecturers
                  .map(
                      (l) => `<tr>
                        <td><div class="adm-person"><span class="adm-avatar" aria-hidden="true">${esc(initials(l.ho_ten))}</span>
                            <span><strong>${esc(l.ho_ten)}</strong><small>${esc(l.email)}${l.trang_thai !== "HOAT_DONG" ? " · đã khoá" : ""}</small></span></div></td>
                        <td>${l.ten_don_vi ? esc(l.ten_don_vi) : '<span style="color:var(--ng-muted)">Chưa phân</span>'}</td>
                        <td class="text-end"><strong>${fmt(l.hoc_phan)}</strong></td>
                        <td class="text-end">${fmt(l.cau_hoi)}</td>
                        <td class="text-end">${fmt(l.ma_tran)}</td>
                        <td class="text-end">${fmt(l.de_thi)}</td>
                        <td class="text-end">${fmt(l.de_da_duyet)}</td>
                        <td>${esc(timeAgo(l.lan_dang_nhap_cuoi))}</td>
                    </tr>`,
                  )
                  .join("")
            : '<tr><td colspan="8" class="adm-empty"><i class="bi bi-people"></i>Chưa có giảng viên nào.</td></tr>';

        $("courseRows").innerHTML = data.courses.length
            ? data.courses
                  .map((c) => {
                      const total = c.de + c.trung_binh + c.kho || 1;
                      const pct = (v) => Math.round((v / total) * 100);
                      return `<tr>
                        <td><strong style="color:var(--ng-ink)">${esc(c.ten_hoc_phan)}</strong><br><small class="adm-mono" style="color:var(--ng-muted)">${esc(c.ma_hoc_phan_code)}${c.trang_thai !== "HOAT_DONG" ? " · ngừng hoạt động" : ""}</small></td>
                        <td>${c.giang_vien ? esc(c.giang_vien) : '<span style="color:var(--ng-muted)">Chưa rõ</span>'}<br><small style="color:var(--ng-muted)">${c.ten_don_vi ? esc(c.ten_don_vi) : "Chưa phân đơn vị"}</small></td>
                        <td class="text-end"><strong>${fmt(c.cau_hoi)}</strong></td>
                        <td>
                            <div class="adm-stack" title="Dễ ${c.de} · Trung bình ${c.trung_binh} · Khó ${c.kho}">
                                ${c.cau_hoi ? `<span style="width:${pct(c.de)}%"></span><span class="tone-peach" style="width:${pct(c.trung_binh)}%"></span><span class="tone-pink" style="width:${pct(c.kho)}%"></span>` : ""}
                            </div>
                            <small style="color:var(--ng-muted)">${fmt(c.de)} · ${fmt(c.trung_binh)} · ${fmt(c.kho)}</small>
                        </td>
                        <td class="text-end">${fmt(c.ma_tran)}</td>
                        <td class="text-end">${fmt(c.de_thi)}</td>
                        <td class="text-end">${fmt(c.de_da_duyet)}</td>
                    </tr>`;
                  })
                  .join("")
            : '<tr><td colspan="7" class="adm-empty"><i class="bi bi-journal"></i>Chưa có học phần nào.</td></tr>';

        $("unusedNote").textContent = `Theo số lần xuất hiện trong các đề đã lưu · ${fmt(o.cau_hoi_chua_dung)} câu đang hoạt động chưa từng được dùng`;
        $("topUsed").innerHTML = data.topUsed.length
            ? data.topUsed
                  .map(
                      (q, i) => `<li>
                        <span class="adm-avatar is-admin" aria-hidden="true">${i + 1}</span>
                        <span class="adm-list-text"><strong>${esc(q.noi_dung_cau_hoi)}</strong>
                            <small><span class="adm-mono">${esc(q.ma_cau_hoi_code)}</span> · ${esc(q.ma_hoc_phan_code)} · ${esc(LEVELS[q.muc_do_kho] || q.muc_do_kho)}</small></span>
                        <span class="adm-badge role-gv">${fmt(q.so_lan_su_dung)} lần</span>
                    </li>`,
                  )
                  .join("")
            : '<li class="adm-empty"><i class="bi bi-inbox"></i>Chưa có đề nào được lưu.</li>';
    }

    function exportCsv(kind) {
        if (!data) return;
        const cell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
        const rows =
            kind === "lecturers"
                ? [["Giảng viên", "Email", "Đơn vị", "Học phần", "Câu hỏi", "Ma trận giữa kỳ", "Đề thi", "Đề đã duyệt", "Đăng nhập gần nhất"]].concat(
                      data.lecturers.map((l) => [l.ho_ten, l.email, l.ten_don_vi || "", l.hoc_phan, l.cau_hoi, l.ma_tran, l.de_thi, l.de_da_duyet, l.lan_dang_nhap_cuoi ? new Date(l.lan_dang_nhap_cuoi).toLocaleString("vi-VN") : ""]),
                  )
                : [["Mã học phần", "Tên học phần", "Giảng viên giảng dạy", "Đơn vị", "Câu hỏi", "Dễ", "Trung bình", "Khó", "Ma trận", "Đề thi", "Đề đã duyệt"]].concat(
                      data.courses.map((c) => [c.ma_hoc_phan_code, c.ten_hoc_phan, c.giang_vien || "", c.ten_don_vi || "", c.cau_hoi, c.de, c.trung_binh, c.kho, c.ma_tran, c.de_thi, c.de_da_duyet]),
                  );
        const csv = "﻿" + rows.map((r) => r.map(cell).join(",")).join("\r\n");
        const link = document.createElement("a");
        link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
        link.download = `thong-ke-${kind === "lecturers" ? "giang-vien" : "hoc-phan"}-${new Date().toISOString().slice(0, 10)}.csv`;
        link.click();
        URL.revokeObjectURL(link.href);
    }

    async function load() {
        try {
            data = await request("/api/admin/reports");
            render();
        } catch (err) {
            toast(err.message, "error");
        }
    }

    document.querySelectorAll("[data-export]").forEach((btn) =>
        btn.addEventListener("click", () => exportCsv(btn.dataset.export)),
    );
    $("refreshBtn").addEventListener("click", load);
    load();
})();
