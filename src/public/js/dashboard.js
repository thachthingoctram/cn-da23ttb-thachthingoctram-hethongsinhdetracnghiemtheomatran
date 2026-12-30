/* Tổng quan giảng viên: quy trình 4 bước, số liệu, ngân hàng theo học phần, đề duyệt gần đây */
const fmt = (n) => new Intl.NumberFormat("vi-VN").format(Number(n || 0));

function escapeHtml(value) {
    return String(value ?? "").replace(
        /[&<>"']/g,
        (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
    );
}

function setToday() {
    const el = document.getElementById("todayDate");
    const text = new Intl.DateTimeFormat("vi-VN", {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
    }).format(new Date());
    el.textContent = text.charAt(0).toUpperCase() + text.slice(1);
}

function setText(id, value) {
    const el = document.getElementById(id);
    if (el) el.textContent = value;
}

/* Bước đã xong: dấu tích; bước kế tiếp: tô màu san hô */
function renderSteps(stats, data) {
    const done = {
        1: stats.questions > 0,
        2: stats.matrices > 0,
        3: stats.exams > 0,
        4: false,
    };
    const notes = {
        1: stats.questions > 0 ? `${fmt(stats.questions)} câu do quản trị viên import` : "Chờ quản trị viên import",
        2: stats.matrices > 0 ? `${fmt(stats.matrices)} ma trận đang áp dụng` : "Cuối kỳ: khoa ban hành · giữa kỳ: tự lập",
        3: stats.exams > 0 ? `${fmt(stats.exams)} đề đã duyệt` : "Chọn ma trận và sinh đề",
        4: "Word · PDF · Excel",
    };
    let nextMarked = false;
    document.querySelectorAll(".qm-step").forEach((a) => {
        const n = Number(a.dataset.step);
        a.classList.remove("is-done", "is-next");
        const b = a.querySelector("b");
        if (done[n]) {
            a.classList.add("is-done");
            b.innerHTML = '<i class="bi bi-check-lg"></i>';
        } else {
            b.textContent = String(n);
            if (!nextMarked && n !== 4) {
                a.classList.add("is-next");
                nextMarked = true;
            }
        }
        const note = a.querySelector("[data-step-note]");
        if (note) note.textContent = a.classList.contains("is-next") ? "Bước tiếp theo" : notes[n];
    });
}

function renderKpis(stats, data) {
    setText("courseCount", fmt(stats.courses));
    setText("questionCount", fmt(stats.questions));
    setText("matrixCount", fmt(stats.matrices));
    setText("examCount", fmt(stats.exams));

    const empty = (data.courses || []).filter((c) => !c.total).length;
    setText("courseNote", empty ? `${empty} học phần chưa có câu hỏi` : "Tất cả đã có câu hỏi");
    setText("matrixNote", (data.matrixCourses || []).join(" · "));
    setText("questionNote", stats.questions ? "Đang hoạt động trong các học phần" : "Chưa có câu hỏi");
}

/* Biểu đồ tròn: theo dạng câu (như bản cũ) */
const LEVELS = [
    ["DE", "Dễ", "#8fd6c8"],
    ["TRUNG_BINH", "Trung bình", "#0f766e"],
    ["KHO", "Khó", "#0b2e2b"],
];
const TYPES = [
    ["NHIEU_LUA_CHON", "Nhiều lựa chọn", "#0f766e"],
    ["DUNG_SAI", "Đúng / Sai", "#8fd6c8"],
    ["GHEP_HOP", "Ghép hợp", "#e9786b"],
    ["DIEN_KHUYET", "Điền khuyết", "#0b2e2b"],
];
let donutChart;
let donutData = { level: [], type: [] };
let donutMode = "type"; // tròn: theo dạng câu; mức độ đã có biểu đồ cột

function renderDonut() {
    const spec = donutMode === "level" ? LEVELS : TYPES;
    const rows = donutData[donutMode] || [];
    const key = donutMode === "level" ? "level" : "type";
    const items = spec
        .map(([k, label, color]) => ({
            label,
            color,
            value: Number(rows.find((r) => r[key] === k)?.total || 0),
        }))
        .filter((x) => x.value || donutMode === "level");
    const total = items.reduce((a, x) => a + x.value, 0);
    setText("donutTotal", fmt(total));
    document.getElementById("donutLegend").innerHTML = items
        .map(
            (x) =>
                `<li><i style="background:${x.color}"></i><span>${escapeHtml(x.label)}</span><strong>${fmt(x.value)}</strong><small>${total ? Math.round((100 * x.value) / total) : 0}%</small></li>`,
        )
        .join("") || '<li class="qm-empty">Chưa có câu hỏi.</li>';

    const canvas = document.getElementById("donutChart");
    if (!window.Chart || !canvas) return;
    const data = total ? items.map((x) => x.value) : [1];
    const colors = total ? items.map((x) => x.color) : ["#e1ece9"];
    if (donutChart) {
        donutChart.data.labels = items.map((x) => x.label);
        donutChart.data.datasets[0].data = data;
        donutChart.data.datasets[0].backgroundColor = colors;
        donutChart.update();
        return;
    }
    donutChart = new Chart(canvas, {
        type: "doughnut",
        data: {
            labels: items.map((x) => x.label),
            datasets: [{ data, backgroundColor: colors, borderWidth: 0, spacing: 2, hoverOffset: 4 }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: "72%",
            animation: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? false : undefined,
            plugins: {
                legend: { display: false },
                tooltip: { enabled: Boolean(total), backgroundColor: "#0b3b37", padding: 10 },
            },
        },
    });
}

function renderCourses(courses) {
    const box = document.getElementById("courseBars");
    if (!courses?.length) {
        box.innerHTML = '<div class="qm-empty">Bạn chưa được phân công học phần nào.</div>';
        return;
    }
    const max = Math.max(...courses.map((c) => c.total), 1);
    box.innerHTML = courses
        .map((c) => {
            const head = `<div class="qm-course-top"><span><strong>${escapeHtml(c.name)}</strong> <span class="code">· ${escapeHtml(c.code)}</span></span>
                <span class="total ${c.total ? "" : "is-empty"}">${c.total ? `${fmt(c.total)} câu` : "Chưa có câu hỏi"}</span></div>`;
            const bar = c.total
                ? `<div class="qm-bar" style="width:${Math.max(4, (100 * c.total) / max)}%"
                       title="Dễ ${c.de} · Trung bình ${c.tb} · Khó ${c.kho}">
                       ${c.de ? `<span class="lv-de" style="flex:${c.de}"></span>` : ""}
                       ${c.tb ? `<span class="lv-tb" style="flex:${c.tb}"></span>` : ""}
                       ${c.kho ? `<span class="lv-kho" style="flex:${c.kho}"></span>` : ""}</div>`
                : '<div class="qm-bar is-empty"></div>';
            return `<a class="qm-course" href="/hocphan-chitiet.html?id=${encodeURIComponent(c.id)}">${head}${bar}</a>`;
        })
        .join("");
}

function renderBatches(batches) {
    const box = document.getElementById("recentBatches");
    if (!batches?.length) {
        box.innerHTML = '<div class="qm-empty">Chưa có đề nào được duyệt.</div>';
        return;
    }
    box.innerHTML = batches
        .map((b) => {
            const variants = Math.max(0, b.versions - 1);
            const parts = [variants ? `Đề gốc + ${variants} mã đề` : "Đề gốc"];
            if (b.questions) parts.push(`${b.questions} câu`);
            if (b.minutes) parts.push(`${b.minutes} phút`);
            const date = b.at
                ? new Date(b.at).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit" })
                : "";
            return `<a class="qm-exam" href="/dethi.html?id=${encodeURIComponent(b.firstId)}">
                <span class="qm-exam-code">${escapeHtml(b.courseCode)}</span>
                <span class="qm-exam-body"><strong>${escapeHtml(b.name)}</strong><small>${escapeHtml(parts.join(" · "))}</small></span>
                <time>${escapeHtml(date)}</time></a>`;
        })
        .join("");
}

function renderNotes(data) {
    const notes = [];
    (data.courses || [])
        .filter((c) => !c.total)
        .forEach((c) =>
            notes.push(
                `${escapeHtml(c.name)} chưa có câu hỏi. Liên hệ quản trị viên để import ngân hàng câu hỏi.`,
            ),
        );
    (data.alerts || []).forEach((a) =>
        notes.push(
            `Ma trận ${escapeHtml(a.ten_ma_tran)}: tổng ô ${fmt(a.tong_so_cau_o_ma_tran)} câu, khác mục tiêu ${fmt(a.tong_so_cau_muc_tieu)} câu.`,
        ),
    );
    document.getElementById("dashNotes").innerHTML = notes
        .slice(0, 3)
        .map((n) => `<div class="qm-note"><i class="bi bi-exclamation-triangle"></i><span>${n}</span></div>`)
        .join("");
}

/* Biểu đồ cột: số câu hỏi theo mức độ (như bản cũ) */
let levelBarChart;
function renderLevelBars(rows) {
    const canvas = document.getElementById("levelBarChart");
    if (!window.Chart || !canvas) return;
    const data = LEVELS.map(([k]) => Number((rows || []).find((r) => r.level === k)?.total || 0));
    if (levelBarChart) levelBarChart.destroy();
    levelBarChart = new Chart(canvas, {
        type: "bar",
        data: {
            labels: LEVELS.map(([, label]) => label),
            datasets: [{
                data,
                backgroundColor: LEVELS.map(([, , color]) => color),
                borderRadius: 8,
                borderSkipped: false,
                maxBarThickness: 56,
            }],
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? false : undefined,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: "#0b3b37",
                    padding: 10,
                    displayColors: false,
                    callbacks: { label: (c) => `${fmt(c.parsed.y)} câu hỏi` },
                },
            },
            scales: {
                x: {
                    grid: { display: false },
                    border: { display: false },
                    ticks: { color: "#4b5f5c", font: { family: "Be Vietnam Pro", size: 13 } },
                },
                y: {
                    beginAtZero: true,
                    grid: { color: "#e3f2ee", drawTicks: false },
                    border: { display: false },
                    ticks: { color: "#7b8f8b", padding: 8, precision: 0, font: { family: "Be Vietnam Pro", size: 12 } },
                },
            },
        },
    });
}

async function loadDashboard() {
    try {
        const response = await fetch("/api/dashboard/stats");
        const data = await response.json();
        if (!response.ok || !data.success) throw new Error(data.message || "Không thể tải dữ liệu");
        renderKpis(data.stats, data);
        renderSteps(data.stats, data);
        renderCourses(data.courses);
        renderBatches(data.batches);
        renderNotes(data);
        donutData = { level: data.difficulty || [], type: data.types || [] };
        renderDonut();
        renderLevelBars(data.difficulty);
    } catch (error) {
        document.getElementById("courseBars").innerHTML =
            `<div class="qm-empty">Không tải được dữ liệu: ${escapeHtml(error.message)}</div>`;
        document.getElementById("recentBatches").innerHTML = "";
    }
}

setToday();
loadDashboard();
