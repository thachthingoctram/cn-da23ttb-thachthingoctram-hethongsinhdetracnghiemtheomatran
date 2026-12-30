/* lib/word-matrix.js — Đọc / tạo file Word (.docx, .doc) theo mẫu BM04 "MA TRẬN ĐỀ THI
   TRẮC NGHIỆM TRÊN MÁY TÍNH" của khoa.

   readWordGrid(buffer, ext)  -> mảng các dòng (mảng chuỗi), cùng dạng lưới mà
                                 lib/matrix-file.js đọc từ Excel:
       - mỗi đoạn văn ngoài bảng ma trận là một dòng một ô ("Môn học: …", "Số lượng câu hỏi: 40 câu"…);
       - bảng có cột "Mã CĐR" giữ nguyên hàng × cột (ô gộp ngang được trải ra đúng số cột).
   buildWordTemplate({ course, rows }) -> Buffer .docx của mẫu BM04, điền sẵn Môn học và các dòng CĐR.

   Không cần thư viện mới: file .docx là ZIP, file .doc là OLE — cả hai mở bằng CFB có sẵn trong gói xlsx.
*/
const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");

const CFB = XLSX.CFB;
const TEMPLATE_PATH = path.join(__dirname, "..", "templates", "file_mau_ma_tran.docx");

/* Bỏ dấu để nhận ra bảng ma trận (có ô "Mã CĐR") */
const plain = (s) =>
    String(s ?? "")
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .replace(/đ/g, "d")
        .replace(/Đ/g, "D")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
const isMatrixTable = (rows) =>
    rows.some((r) => r.some((c) => /^ma (cdr|chuan dau ra|kqht)/.test(plain(c))));

/* Dòng kẻ chấm của mẫu ("…………", "......", "____") được coi là ô trống */
const stripLeaders = (s) =>
    String(s ?? "")
        .replace(/…+|\.{2,}|_{2,}/g, " ")
        .replace(/\s+/g, " ")
        .trim();

const clean = (s) =>
    String(s ?? "")
        .replace(/ /g, " ")
        .replace(/\s+/g, " ")
        .trim();

/* Bảng -> các dòng lưới */
function tableToGrid(table, out) {
    // table: [{ cells: [{ text, span }] }]
    const rows = table.map((r) => r.cells.map((c) => clean(c.text)));
    if (isMatrixTable(rows)) {
        table.forEach((r) => {
            const line = [];
            r.cells.forEach((c) => {
                line.push(clean(c.text));
                for (let k = 1; k < (c.span || 1); k++) line.push("");
            });
            out.push(line);
        });
    } else {
        // Bảng trình bày (tiêu đề trường, ô "Môn học / Số lượng câu hỏi…"): mỗi đoạn một dòng
        table.forEach((r) =>
            r.cells.forEach((c) =>
                (c.paragraphs || [c.text]).forEach((p) => {
                    const t = stripLeaders(p);
                    if (t) out.push([t]);
                }),
            ),
        );
    }
}

/* ======================= .docx ======================= */
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decodeXml = (s) =>
    s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
        if (e[0] === "#")
            return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
        return ENTITIES[e.toLowerCase()] ?? m;
    });

function zipEntry(zip, name) {
    const i = zip.FullPaths.findIndex((p) => p.replace(/^Root Entry\//, "") === name);
    return i < 0 ? null : zip.FileIndex[i];
}

function readDocxBlocks(buffer) {
    const zip = CFB.read(buffer, { type: "buffer" });
    const entry = zipEntry(zip, "word/document.xml");
    if (!entry) throw new Error("File .docx không có word/document.xml.");
    const xml = Buffer.from(entry.content).toString("utf8");
    const body = xml.slice(Math.max(0, xml.indexOf("<w:body")));

    const out = [];
    let depth = 0; // độ sâu bảng
    let table = null;
    let row = null;
    let cell = null;
    let para = null; // chuỗi đoạn hiện tại
    let inText = false;
    const re = /<(\/?)(w:[A-Za-z]+)\b([^>]*?)(\/?)>|([^<]+)/g;
    let m;
    while ((m = re.exec(body))) {
        if (m[5] != null) {
            if (inText && para != null) para += decodeXml(m[5]);
            continue;
        }
        const closing = m[1] === "/";
        const name = m[2];
        const selfClose = m[4] === "/";
        const attrs = m[3] || "";
        switch (name) {
            case "w:tbl":
                if (!closing) {
                    depth++;
                    if (depth === 1) table = [];
                } else {
                    if (depth === 1 && table) out.push({ table });
                    if (depth === 1) table = null;
                    depth = Math.max(0, depth - 1);
                }
                break;
            case "w:tr":
                if (depth !== 1) break;
                if (!closing) row = { cells: [] };
                else if (row) {
                    table.push(row);
                    row = null;
                }
                break;
            case "w:tc":
                if (depth !== 1) break;
                if (!closing) cell = { paragraphs: [], span: 1 };
                else if (cell && row) {
                    cell.text = cell.paragraphs.join(" ");
                    row.cells.push(cell);
                    cell = null;
                }
                break;
            case "w:gridSpan":
                if (depth === 1 && cell) {
                    const v = attrs.match(/w:val="(\d+)"/);
                    if (v) cell.span = Math.max(1, Number(v[1]));
                }
                break;
            case "w:p":
                if (selfClose) {
                    break;
                }
                if (!closing) para = para != null && depth > 1 ? para : "";
                else if (para != null) {
                    if (depth > 1) {
                        para += " "; // bảng lồng: gộp vào ô của bảng ngoài
                        break;
                    }
                    if (cell) cell.paragraphs.push(para);
                    else if (!depth) out.push({ p: para });
                    para = null;
                }
                break;
            case "w:t":
                inText = !closing && !selfClose;
                break;
            case "w:sym": {
                // Ký hiệu font Symbol / Wingdings (mũi tên trong đáp án…)
                const ch = (attrs.match(/w:char="([0-9A-Fa-f]+)"/) || [])[1];
                const SYM = { F0E0: "→", F0E8: "→", F0DE: "⇒", F0AE: "→", F0B7: "•" };
                if (para != null && ch) para += SYM[ch.toUpperCase()] || "";
                break;
            }
            case "w:tab":
            case "w:br":
            case "w:cr":
                if (para != null && !closing) para += " ";
                break;
            default:
                break;
        }
    }
    return out;
}

/* ======================= .doc (Word 97–2003) ======================= */
function streamOf(ole, name) {
    const i = ole.FullPaths.findIndex((p) => p.replace(/^Root Entry\//, "").toLowerCase() === name.toLowerCase());
    return i < 0 ? null : Buffer.from(ole.FileIndex[i].content);
}

/* Đọc danh sách sprm, gọi fn(sprm, operandBuffer) */
function eachSprm(buf, start, end, fn) {
    let o = start;
    while (o + 2 <= end) {
        const sprm = buf.readUInt16LE(o);
        o += 2;
        const spra = sprm >> 13;
        let size;
        if (sprm === 0xd608 || sprm === 0xd606) {
            // sprmTDefTable / sprmTDefTable10: cb 2 byte, dữ liệu dài cb - 1
            size = 2 + buf.readUInt16LE(o) - 1;
        } else if (sprm === 0xc615) {
            const cb = buf[o];
            size = cb === 255 ? 1 + buf[o + 1] * 4 + 2 : 1 + cb; // sprmPChgTabs
        } else if (spra === 6) size = 1 + buf[o];
        else size = [1, 1, 2, 4, 2, 2, 0, 3][spra];
        if (o + size > end) break;
        fn(sprm, buf.subarray(o, o + size));
        o += size;
    }
}

function readDocBlocks(buffer) {
    const ole = CFB.read(buffer, { type: "buffer" });
    const wd = streamOf(ole, "WordDocument");
    if (!wd || wd.readUInt16LE(0) !== 0xa5ec) throw new Error("Không phải file Word 97–2003.");
    const flags = wd.readUInt16LE(0x0a);
    if (flags & 0x0100) throw new Error("File Word đang đặt mật khẩu.");
    const table = streamOf(ole, flags & 0x0200 ? "1Table" : "0Table");
    if (!table) throw new Error("File .doc thiếu luồng Table.");
    const ccpText = wd.readInt32LE(0x4c);
    const fcClx = wd.readUInt32LE(0x1a2);
    const lcbClx = wd.readUInt32LE(0x1a6);
    const dataStream = streamOf(ole, "Data"); // sprmPHugePapx trỏ sang đây
    const fcBtePapx = wd.readUInt32LE(0x102);
    const lcbBtePapx = wd.readUInt32LE(0x106);

    // 1. Bảng mảnh văn bản (piece table)
    let o = fcClx;
    const clxEnd = fcClx + lcbClx;
    while (o < clxEnd && table[o] === 0x01) o += 3 + table.readUInt16LE(o + 1);
    if (table[o] !== 0x02) throw new Error("Không đọc được bảng văn bản của file .doc.");
    const lcb = table.readUInt32LE(o + 1);
    o += 5;
    const n = (lcb - 4) / 12;
    const pieces = [];
    for (let i = 0; i < n; i++) {
        const cpStart = table.readInt32LE(o + i * 4);
        const cpEnd = table.readInt32LE(o + (i + 1) * 4);
        const pcd = o + (n + 1) * 4 + i * 8;
        const fcRaw = table.readUInt32LE(pcd + 2);
        const compressed = Boolean(fcRaw & 0x40000000);
        const fc = compressed ? (fcRaw & 0x3fffffff) / 2 : fcRaw;
        pieces.push({ cpStart, cpEnd, fc, compressed });
    }

    // 2. Ký tự kèm vị trí byte (FC) để tra thuộc tính đoạn
    const CP1252 = { 0x80: 0x20ac, 0x82: 0x201a, 0x83: 0x192, 0x84: 0x201e, 0x85: 0x2026, 0x86: 0x2020, 0x87: 0x2021, 0x88: 0x2c6, 0x89: 0x2030, 0x8a: 0x160, 0x8b: 0x2039, 0x8c: 0x152, 0x8e: 0x17d, 0x91: 0x2018, 0x92: 0x2019, 0x93: 0x201c, 0x94: 0x201d, 0x95: 0x2022, 0x96: 0x2013, 0x97: 0x2014, 0x98: 0x2dc, 0x99: 0x2122, 0x9a: 0x161, 0x9b: 0x203a, 0x9c: 0x153, 0x9e: 0x17e, 0x9f: 0x178 };
    const chars = [];
    for (const p of pieces) {
        for (let cp = p.cpStart; cp < Math.min(p.cpEnd, ccpText); cp++) {
            const k = cp - p.cpStart;
            if (p.compressed) {
                const b = wd[p.fc + k];
                chars.push({ c: b, fc: p.fc + k });
            } else {
                chars.push({ c: wd.readUInt16LE(p.fc + k * 2), fc: p.fc + k * 2 });
            }
            if (p.compressed && chars[chars.length - 1].c >= 0x80 && CP1252[chars[chars.length - 1].c])
                chars[chars.length - 1].c = CP1252[chars[chars.length - 1].c];
        }
    }

    // 3. Thuộc tính đoạn (PAPX) theo FC: fInTable, fTtp, ranh giới ô (sprmTDefTable)
    const nBte = (lcbBtePapx - 4) / 8;
    const bteFc = [];
    const btePn = [];
    for (let i = 0; i <= nBte; i++) bteFc.push(table.readUInt32LE(fcBtePapx + i * 4));
    for (let i = 0; i < nBte; i++) btePn.push(table.readUInt32LE(fcBtePapx + (nBte + 1) * 4 + i * 4) & 0x3fffff);
    const fkpCache = new Map();
    function fkp(pn) {
        if (fkpCache.has(pn)) return fkpCache.get(pn);
        const base = pn * 512;
        const crun = wd[base + 511];
        const rgfc = [];
        for (let i = 0; i <= crun; i++) rgfc.push(wd.readUInt32LE(base + i * 4));
        const props = [];
        for (let i = 0; i < crun; i++) {
            const bOff = wd[base + (crun + 1) * 4 + i * 13] * 2;
            const prop = { inTable: false, ttp: false, centers: null };
            if (bOff) {
                let p = base + bOff;
                let cb = wd[p++];
                let size;
                if (cb === 0) size = 2 * wd[p++];
                else size = 2 * cb - 1;
                const start = p + 2; // bỏ istd
                const apply = (sprm, op) => {
                    if (sprm === 0x6646 && dataStream && op.length >= 4) {
                        // sprmPHugePapx: thuộc tính đoạn quá dài nằm ở luồng Data
                        const at = op.readUInt32LE(0);
                        if (at + 2 <= dataStream.length) {
                            const cbHuge = dataStream.readUInt16LE(at);
                            eachSprm(dataStream, at + 2, Math.min(dataStream.length, at + 2 + cbHuge), apply);
                        }
                    } else if (sprm === 0x2416) prop.inTable = op[0] !== 0;
                    else if (sprm === 0x2417) prop.ttp = op[0] !== 0;
                    else if (sprm === 0xd608 && op.length >= 3) {
                        const itcMac = op[2];
                        const centers = [];
                        for (let k = 0; k <= itcMac && 3 + k * 2 + 1 < op.length; k++) centers.push(op.readInt16LE(3 + k * 2));
                        prop.centers = centers;
                    }
                };
                eachSprm(wd, start, p + size, apply);
            }
            props.push(prop);
        }
        const v = { rgfc, props };
        fkpCache.set(pn, v);
        return v;
    }
    function papAt(fc) {
        let lo = 0;
        let hi = nBte - 1;
        let idx = -1;
        while (lo <= hi) {
            const mid = (lo + hi) >> 1;
            if (bteFc[mid] <= fc) {
                idx = mid;
                lo = mid + 1;
            } else hi = mid - 1;
        }
        if (idx < 0) return { inTable: false, ttp: false };
        const f = fkp(btePn[idx]);
        for (let i = 0; i < f.props.length; i++) if (fc >= f.rgfc[i] && fc < f.rgfc[i + 1]) return f.props[i];
        return { inTable: false, ttp: false };
    }

    // 4. Dựng đoạn văn / bảng
    const out = [];
    let text = "";
    let field = 0; // >0: đang trong mã trường (giữa 0x13 và 0x14)
    let cellParas = [];
    let rowCells = [];
    let rows = []; // [{ cells: [{text, paragraphs}], centers }]
    const flushTable = () => {
        if (!rows.length) return;
        // Ô gộp ngang: số cột lưới giữa hai ranh giới của ô
        const bounds = [...new Set(rows.flatMap((r) => r.centers || []))].sort((a, b) => a - b);
        const table = rows.map((r) => {
            const cs = r.centers;
            return {
                cells: r.cells.map((c, i) => {
                    let span = 1;
                    if (cs && cs.length === r.cells.length + 1) {
                        const a = bounds.indexOf(cs[i]);
                        const b = bounds.indexOf(cs[i + 1]);
                        if (a >= 0 && b > a) span = b - a;
                    }
                    return { ...c, span };
                }),
            };
        });
        out.push({ table });
        rows = [];
    };
    for (const { c, fc } of chars) {
        if (c === 0x13) {
            field++;
            continue;
        }
        if (c === 0x14) {
            field = Math.max(0, field - 1);
            continue;
        }
        if (c === 0x15) continue;
        if (field) continue;
        if (c === 0x0d || c === 0x0c) {
            const pap = papAt(fc);
            if (pap.inTable) cellParas.push(text);
            else {
                flushTable();
                out.push({ p: text });
            }
            text = "";
            continue;
        }
        if (c === 0x07) {
            const pap = papAt(fc);
            if (pap.ttp) {
                rows.push({ cells: rowCells, centers: pap.centers });
                rowCells = [];
            } else {
                cellParas.push(text);
                rowCells.push({ paragraphs: cellParas, text: cellParas.join(" ") });
                cellParas = [];
            }
            text = "";
            continue;
        }
        if (c === 0x0b || c === 0x09 || c === 0xa0) text += " ";
        else if (c === 0x1e) text += "-";
        else if (c >= 0x20 && c !== 0x1f) text += String.fromCodePoint(c);
    }
    flushTable();
    if (text) out.push({ p: text });
    return out;
}

/* Nội dung file Word theo thứ tự: [{ p: "đoạn văn" } | { table: [{ cells: [{ text, paragraphs, span }] }] }] */
function readWordBlocks(buffer, ext) {
    const isZip = buffer.length > 4 && buffer[0] === 0x50 && buffer[1] === 0x4b;
    const isOle = buffer.length > 8 && buffer.readUInt32LE(0) === 0xe011cfd0;
    if (isZip) return readDocxBlocks(buffer);
    if (isOle) return readDocBlocks(buffer);
    throw new Error(`File .${ext || "?"} không đúng định dạng Word.`);
}

function readWordGrid(buffer, ext) {
    const out = [];
    readWordBlocks(buffer, ext).forEach((b) => {
        if (b.table) tableToGrid(b.table, out);
        else {
            const t = stripLeaders(b.p);
            if (t) out.push([t]);
        }
    });
    return out;
}

/* ======================= Tạo file mẫu .docx (BM04) ======================= */
const escXml = (s) =>
    String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/* Thay toàn bộ chữ của một ô (giữ định dạng đoạn) */
function setCellText(tcXml, value) {
    const firstP = tcXml.indexOf("<w:p>") >= 0 ? tcXml.indexOf("<w:p>") : tcXml.indexOf("<w:p ");
    const endFirstP = tcXml.indexOf("</w:p>", firstP);
    const head = tcXml.slice(0, firstP);
    const pXml = tcXml.slice(firstP, endFirstP);
    const pPr = (pXml.match(/<w:pPr>[\s\S]*?<\/w:pPr>/) || [""])[0];
    const pOpen = pXml.match(/^<w:p[^>]*>/)[0];
    const run = value === "" || value == null ? "" : `<w:r><w:t xml:space="preserve">${escXml(value)}</w:t></w:r>`;
    return `${head}${pOpen}${pPr}${run}</w:p></w:tc>`;
}

function splitCells(trXml) {
    const cells = [];
    const re = /<w:tc>[\s\S]*?<\/w:tc>/g;
    let m;
    while ((m = re.exec(trXml))) cells.push({ start: m.index, end: m.index + m[0].length, xml: m[0] });
    return cells;
}

/* course: { code, name }; rows: [{ outcomeCode, outcomeContent }] */
function buildWordTemplate({ course, rows } = {}) {
    const zip = CFB.read(fs.readFileSync(TEMPLATE_PATH), { type: "buffer" });
    const entry = zipEntry(zip, "word/document.xml");
    let xml = Buffer.from(entry.content).toString("utf8");

    // Môn học
    if (course) {
        const i = xml.indexOf("Môn học");
        const pStart = xml.lastIndexOf("<w:p>", i);
        const pEnd = xml.indexOf("</w:p>", i) + 6;
        let p = xml.slice(pStart, pEnd);
        let first = true;
        p = p.replace(/<w:t(?: [^>]*)?>[\s\S]*?<\/w:t>/g, (t) => {
            if (first) {
                first = false;
                return `<w:t xml:space="preserve">Môn học: ${escXml(`${course.name} (${course.code})`)}</w:t>`;
            }
            return "<w:t></w:t>";
        });
        xml = xml.slice(0, pStart) + p + xml.slice(pEnd);
    }

    // Các dòng CĐR của bảng ma trận
    if (rows && rows.length) {
        const h = xml.indexOf("Mã CĐR");
        const tStart = xml.lastIndexOf("<w:tbl>", h);
        const tEnd = xml.indexOf("</w:tbl>", h);
        const tbl = xml.slice(tStart, tEnd);
        const trs = [];
        const re = /<w:tr[ >][\s\S]*?<\/w:tr>/g;
        let m;
        while ((m = re.exec(tbl))) trs.push({ start: m.index, end: m.index + m[0].length, xml: m[0] });
        // Dòng dữ liệu: ô đầu là số thứ tự; dòng cuối là "Tổng cộng"
        const dataIdx = trs
            .map((t, i) => ({ i, first: (splitCells(t.xml)[0]?.xml || "").replace(/<[^>]+>/g, "").trim() }))
            .filter((x) => /^\d+$/.test(x.first) && x.i >= 3)
            .map((x) => x.i);
        if (dataIdx.length) {
            const sample = trs[dataIdx[0]].xml;
            const cells = splitCells(sample);
            const newRows = rows
                .map((r, k) => {
                    const values = [String(k + 1), r.outcomeCode, r.outcomeContent, "", "", "", ""];
                    let out = "";
                    let last = 0;
                    cells.forEach((c, ci) => {
                        out += sample.slice(last, c.start) + setCellText(c.xml, values[ci] ?? "");
                        last = c.end;
                    });
                    return out + sample.slice(last);
                })
                .join("");
            const from = trs[dataIdx[0]].start;
            const to = trs[dataIdx[dataIdx.length - 1]].end;
            const newTbl = tbl.slice(0, from) + newRows + tbl.slice(to);
            xml = xml.slice(0, tStart) + newTbl + xml.slice(tEnd);
        }
    }

    entry.content = Buffer.from(xml, "utf8");
    entry.size = entry.content.length;
    return CFB.write(zip, { fileType: "zip", type: "buffer", compression: true });
}

module.exports = { readWordGrid, readWordBlocks, buildWordTemplate, zipEntry, TEMPLATE_PATH, plain, clean };
