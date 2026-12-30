document.addEventListener("academic-courses-loaded", () => {
    const el = document.getElementById("academicCourseSelect");
    if (!el || typeof TomSelect === "undefined") return;

    if (el.tomselect) el.tomselect.destroy();

    const ts = new TomSelect(el, {
        create: false,
        allowEmptyOption: true,
        maxOptions: null,
        placeholder: "Chọn học phần",
        searchField: ["text"],
        openOnFocus: true,
        closeAfterSelect: true,
        dropdownParent: "body",
        render: {
            no_results: () =>
                '<div class="no-results">Không tìm thấy học phần</div>',
        },
    });

    // Mỗi lần mở: xóa chữ đang gõ để hiện đủ danh sách
    ts.on("dropdown_open", () => ts.setTextboxValue(""));

    // Không tự gọi ts.open() khi nhấn chuột: Tom Select đã tự mở khi click,
    // mở thêm lần nữa làm danh sách bật lên rồi đóng ngay (phải nhấn giữ mới chọn được).

    window.academicCourseTomSelect = ts;
});
