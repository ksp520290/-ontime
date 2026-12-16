/* ===========================================================
   export.js
   進行表を Excel(.xlsx) / 印刷用PDF(.pdf) / 一括ZIP に書き出し、
   CSV / TSV / JSON / xlsx から表データを取り込む（フロントエンドのみ）。
   依存: xlsx-js-style (XLSX), jsPDF (jspdf), JSZip  ※ CDN
   RB.Store / RB.Timer / RB.Util を利用する。
   =========================================================== */

(function (global) {
  const RB = (global.RB = global.RB || {});

  const MARK = "(要確認)";
  const BLUE = "0000FF";
  const UNREADABLE = "[判読不可]";
  const SHEETS_KEY = "runtimeboard_export_sheets_v1"; // 取込んだ「別シート」の保管先
  const XL_FONT = "Yu Gothic"; // 未インストール環境では Excel 側で Meiryo 等に置換される
  const PDF_FONT_STACK =
    '"Noto Sans JP","Yu Gothic","Meiryo","Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans CJK JP","MS PGothic",sans-serif';

  // ---------------- 列定義（階層ヘッダーはフラット化済み） ----------------
  const CORE_COLS = [
    { key: "cue", label: "キュー", align: "center" },
    { key: "title", label: "タイトル" },
    { key: "subtitle", label: "副題" },
    { key: "presenter", label: "出演・担当" },
    { key: "t_plan", label: "時間_予定", align: "center" },
    { key: "t_end", label: "時間_終了", align: "center" },
    { key: "t_actual", label: "時間_本番", align: "center" },
    { key: "t_delay", label: "時間_遅延", align: "center" },
    { key: "t_dur", label: "時間_所要時間", align: "center" },
    { key: "curtain", label: "緞帳_下手", align: "center" },
    { key: "kamite", label: "上手_メモ" },
    { key: "l_inter", label: "照明_幕間", align: "center" },
    { key: "l_arena", label: "照明_アリーナ", align: "center" },
    { key: "l_work", label: "照明_作業灯", align: "center" },
    { key: "l_memo", label: "照明_メモ" },
    { key: "s_mc", label: "音響_司会", align: "center" },
    { key: "s_src", label: "音響_音源" },
    { key: "s_mic", label: "音響_マイク" },
    { key: "note", label: "備考" },
  ];
  const CORE_KEYS = CORE_COLS.map((c) => c.key);

  // 取り込み時の見出しエイリアス（正規化後の文字列 → キー）
  const ALIASES = {
    cue: ["キュー", "cue", "no", "番号", "#"],
    type: ["種別", "type"],
    title: ["タイトル", "プログラム", "項目", "内容", "演目", "題名"],
    subtitle: ["副題", "サブタイトル"],
    presenter: ["出演担当", "出演", "担当", "団体", "団体名", "出演者"],
    t_plan: ["時間予定", "予定", "開始", "時間開始", "予定時間"],
    t_end: ["時間終了", "終了"],
    t_actual: ["時間本番", "本番", "本番時間"],
    t_delay: ["時間遅延", "遅延"],
    t_dur: ["時間所要時間", "所要時間", "尺", "時間尺", "時間細分化", "細分化"],
    curtain: ["緞帳下手", "緞帳", "下手緞帳", "下手"],
    kamite: ["上手メモ", "上手"],
    l_inter: ["照明幕間", "幕間"],
    l_arena: ["照明アリーナ", "アリーナ"],
    l_work: ["照明作業灯", "作業灯"],
    l_memo: ["照明メモ"],
    s_mc: ["音響司会", "司会"],
    s_src: ["音響音源", "音源", "音響cd", "cd"],
    s_mic: ["音響マイク", "マイク"],
    note: ["備考", "メモ", "ノート"],
  };
  const ALIAS_MAP = {};
  Object.keys(ALIASES).forEach((k) => ALIASES[k].forEach((a) => (ALIAS_MAP[normHead(a)] = k)));

  function normHead(s) {
    return String(s == null ? "" : s)
      .replace(/[\s\u3000_＿／/・()（）\-－]/g, "")
      .toLowerCase();
  }

  // ---------------- 共通ヘルパー ----------------
  function str(v) {
    return v == null ? "" : String(v).replace(/\r\n?/g, "\n");
  }
  function isBlueText(t) {
    return /要確認|判読不可/.test(t);
  }
  function lib(name) {
    const m = { XLSX: global.XLSX, JSZip: global.JSZip, jsPDF: global.jspdf && global.jspdf.jsPDF };
    if (!m[name]) throw new Error(name + " ライブラリを読み込めませんでした（ネットワークを確認してください）");
    return m[name];
  }
  function toast(msg) {
    if (RB.Util && RB.Util.toast) RB.Util.toast(msg);
    else console.log(msg);
  }
  function pad2(n) {
    return String(n).padStart(2, "0");
  }
  function stamp() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }
  function download(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      URL.revokeObjectURL(a.href);
      a.remove();
    }, 1500);
  }

  // ---------------- データ → 表モデル ----------------
  /**
   * 表モデル: { name, title, venue, startTime, columns:[{key,label,align}], rows:[{kind, cells:{key:text}}] }
   * kind: 'event' | 'mc' | 'block'
   */
  function buildDataset(state, nameOverride) {
    const Timer = RB.Timer;
    const schedule = Timer.buildSchedule(state);
    const cueMap = Timer.buildCueNumbers(state);
    const extraLabels = [];
    state.events.forEach((e) => {
      Object.keys(e.extra || {}).forEach((k) => {
        if (!extraLabels.includes(k)) extraLabels.push(k);
      });
    });

    const rows = state.events.map((e) => {
      const cells = {};
      if (e.type === "block") {
        cells.title = str(e.title);
        return { kind: "block", cells: finalizeCells(cells, e) };
      }
      const sch = schedule.get(e.id);
      const isMc = e.type === "mc";
      cells.cue = isMc ? "-" : String(cueMap.get(e.id) || "");
      cells.title = str(e.title);
      cells.subtitle = str(e.subtitle);
      cells.presenter = str(e.presenter);
      cells.t_plan = sch ? Timer.formatClock(sch.start) : "";
      cells.t_end = sch ? Timer.formatClock(sch.end) : "";
      cells.t_actual = str(e.actualTime);
      cells.t_delay = str(e.delay);
      cells.t_dur = Timer.formatSeconds(e.duration || 0);
      cells.curtain = e.curtain === "up" ? "上げ" : e.curtain === "down" ? "下げ" : "";
      cells.kamite = str(e.memoKamite);
      cells.l_inter = e.lightIntermission ? "○" : "";
      cells.l_arena = e.lightArena ? "○" : "";
      cells.l_work = e.lightWork ? "○" : "";
      cells.l_memo = str(e.memoLighting);
      cells.s_mc = e.groupMc ? "○" : "";
      cells.s_src = str(e.soundSource);
      cells.s_mic = str(e.mic);
      cells.note = (e.skip ? "【スキップ】" : "") + str(e.note);
      extraLabels.forEach((k) => (cells["x:" + k] = str((e.extra || {})[k])));
      return { kind: isMc ? "mc" : "event", cells: finalizeCells(cells, e) };
    });

    const columns = CORE_COLS.map((c) => Object.assign({}, c)).concat(
      extraLabels.map((k) => ({ key: "x:" + k, label: k }))
    );
    return {
      name: nameOverride || (state.project && state.project.title) || "進行表",
      title: (state.project && state.project.title) || "進行表",
      venue: (state.project && state.project.venue) || "",
      startTime: (state.project && state.project.startTime) || "",
      columns,
      rows,
    };
  }

  /** 要確認フラグ（e.unsure: true | キー配列）のセル末尾に (要確認) を付ける。 */
  function finalizeCells(cells, e) {
    const u = e && e.unsure;
    if (!u) return cells;
    const keys = u === true ? Object.keys(cells).filter((k) => cells[k] && k !== "cue") : Array.isArray(u) ? u : [];
    keys.forEach((k) => {
      if (!(k in cells) && !CORE_KEYS.includes(k)) return;
      const t = str(cells[k]);
      if (!isBlueText(t)) cells[k] = t + MARK;
    });
    return cells;
  }

  function loadStoredSheets() {
    try {
      const a = JSON.parse(localStorage.getItem(SHEETS_KEY) || "[]");
      return Array.isArray(a) ? a : [];
    } catch (e) {
      return [];
    }
  }
  function saveStoredSheets(list) {
    try {
      localStorage.setItem(SHEETS_KEY, JSON.stringify(list));
    } catch (e) {
      console.warn("sheets save failed", e);
    }
  }

  /** 現在の進行表 ＋ 取込んで保管した別シート（= 全イベントデータ） */
  function collectDatasets() {
    const list = [buildDataset(RB.Store.getState())];
    loadStoredSheets().forEach((s) => {
      if (s && Array.isArray(s.columns) && Array.isArray(s.rows)) list.push(s);
    });
    return list;
  }

  // ---------------- 文字幅（Excel 列幅・行高さの計算用） ----------------
  function charW(ch) {
    const c = ch.codePointAt(0);
    if (c <= 0x7e || (c >= 0xff61 && c <= 0xff9f)) return 1; // 半角
    return 2.1; // 全角は半角の約2.1倍
  }
  function textW(s) {
    let w = 0;
    for (const ch of s) w += charW(ch);
    return w;
  }
  /** 幅 w（半角換算）で折り返したときの行数 */
  function countLines(text, w) {
    const usable = Math.max(1, w);
    let n = 0;
    str(text)
      .split("\n")
      .forEach((line) => {
        n += Math.max(1, Math.ceil(textW(line) / usable));
      });
    return n;
  }

  function uniqueSheetName(name, used) {
    let base = str(name).replace(/[\[\]:*?/\\]/g, "_").replace(/^'+|'+$/g, "").trim() || "進行表";
    base = base.slice(0, 31);
    let n = base;
    let i = 2;
    while (used.has(n.toLowerCase())) {
      const suf = "_" + i++;
      n = base.slice(0, 31 - suf.length) + suf;
    }
    used.add(n.toLowerCase());
    return n;
  }

  // ---------------- Excel ----------------
  const XL_SZ = 10;
  const XL_LINE_PT = 15; // 10pt フォントの1行あたり（余裕込み）
  const XL_ROW_BUF = 8; // 行高さバッファ(pt)
  const XL_COL_BUF = 3; // 列幅バッファ(文字)
  const XL_COL_MIN = 7;
  const XL_COL_MAX = 48;

  function xlBorder() {
    const b = { style: "thin", color: { rgb: "808080" } };
    return { top: b, bottom: b, left: b, right: b };
  }
  function xlStyle(o) {
    o = o || {};
    return {
      font: { name: XL_FONT, sz: XL_SZ, bold: !!o.bold, color: { rgb: o.color || "000000" } },
      fill: o.fill ? { patternType: "solid", fgColor: { rgb: o.fill }, bgColor: { rgb: o.fill } } : undefined,
      border: xlBorder(),
      alignment: { wrapText: true, vertical: "center", horizontal: o.align || "left" },
    };
  }

  function buildSheet(ds) {
    const XLSX = lib("XLSX");
    const cols = ds.columns;
    const ws = {};
    const R = (r, c) => XLSX.utils.encode_cell({ r, c });

    // --- 列幅（全角=約2.1、＋バッファ） ---
    const widths = cols.map((c, ci) => {
      let m = textW(c.label);
      ds.rows.forEach((row) => {
        if (row.kind === "block") return; // 見出し行は結合セルなので列幅に含めない
        str(row.cells[c.key])
          .split("\n")
          .forEach((line) => (m = Math.max(m, textW(line))));
      });
      return Math.min(XL_COL_MAX, Math.max(XL_COL_MIN, Math.ceil(m + XL_COL_BUF)));
    });
    const usableOf = (ci) => Math.max(1, widths[ci] - 2); // 実際に文字が入る幅（余白2文字分を控除）

    // --- ヘッダー ---
    cols.forEach((c, ci) => {
      ws[R(0, ci)] = { v: c.label, t: "s", z: "@", s: xlStyle({ bold: true, fill: "D9E1F2", align: "center" }) };
    });
    const rowsInfo = [];
    const headLines = Math.max(...cols.map((c, ci) => countLines(c.label, usableOf(ci))));
    rowsInfo.push({ hpt: Math.min(409, headLines * XL_LINE_PT + XL_ROW_BUF + 2) });

    // --- 本体 ---
    const merges = [];
    ds.rows.forEach((row, ri) => {
      const r = ri + 1;
      if (row.kind === "block") {
        const text = str(row.cells.title);
        const style = xlStyle({ bold: true, fill: "E7E6E6", color: isBlueText(text) ? BLUE : "000000" });
        cols.forEach((c, ci) => {
          ws[R(r, ci)] = { v: ci === 0 ? text : "", t: "s", z: "@", s: style };
        });
        if (cols.length > 1) merges.push({ s: { r, c: 0 }, e: { r, c: cols.length - 1 } });
        const total = widths.reduce((a, b) => a + b, 0) - 2;
        rowsInfo.push({ hpt: Math.min(409, countLines(text, total) * XL_LINE_PT + XL_ROW_BUF + 2) });
        return;
      }
      let maxLines = 1;
      cols.forEach((c, ci) => {
        const text = str(row.cells[c.key]);
        const style = xlStyle({
          color: isBlueText(text) ? BLUE : "000000",
          fill: row.kind === "mc" ? "F2F2F2" : undefined,
          align: c.align || "left",
        });
        ws[R(r, ci)] = { v: text, t: "s", z: "@", s: style };
        maxLines = Math.max(maxLines, countLines(text, usableOf(ci)));
      });
      rowsInfo.push({ hpt: Math.min(409, Math.max(24, maxLines * XL_LINE_PT + XL_ROW_BUF)) });
    });

    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: ds.rows.length, c: cols.length - 1 } });
    ws["!cols"] = widths.map((w) => ({ wch: w }));
    ws["!rows"] = rowsInfo;
    if (merges.length) ws["!merges"] = merges;
    ws["!margins"] = { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 };
    return ws;
  }

  /** シートXMLへ ウィンドウ枠固定・A4横・横1ページ・フッターを書き込む */
  async function patchWorkbook(buf, hdrRows) {
    hdrRows = hdrRows || 1;
    const JSZip = lib("JSZip");
    const zip = await JSZip.loadAsync(buf);
    const names = Object.keys(zip.files).filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n));
    for (const n of names) {
      let xml = await zip.file(n).async("string");
      // 既存要素を取り除いてから所定の位置に入れ直す
      xml = xml
        .replace(/<sheetPr[^>]*\/>/, "")
        .replace(/<sheetPr[^>]*>[\s\S]*?<\/sheetPr>/, "")
        .replace(/<sheetViews>[\s\S]*?<\/sheetViews>/, "")
        .replace(/<pageSetup[^>]*\/>/, "")
        .replace(/<headerFooter>[\s\S]*?<\/headerFooter>/, "")
        .replace(/<printOptions[^>]*\/>/, "");
      const sheetPr = '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>';
      const views =
        `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${hdrRows}" topLeftCell="A${hdrRows + 1}" activePane="bottomLeft" state="frozen"/>` +
        `<selection pane="bottomLeft" activeCell="A${hdrRows + 1}" sqref="A${hdrRows + 1}"/></sheetView></sheetViews>`;
      xml = xml.replace(/(<worksheet\b[^>]*>)/, "$1" + sheetPr);
      // sheetViews は dimension の直後（無ければ sheetPr の直後）
      if (/<dimension[^>]*\/>/.test(xml)) xml = xml.replace(/(<dimension[^>]*\/>)/, "$1" + views);
      else xml = xml.replace(sheetPr, sheetPr + views);
      const tail =
        '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
        '<headerFooter><oddFooter>&amp;C&amp;P / &amp;N</oddFooter></headerFooter>';
      if (/<pageMargins[^>]*\/>/.test(xml)) xml = xml.replace(/(<pageMargins[^>]*\/>)/, "$1" + tail);
      else xml = xml.replace("</worksheet>", tail + "</worksheet>");
      zip.file(n, xml);
    }
    return zip.generateAsync({ type: "arraybuffer", compression: "DEFLATE" });
  }

  async function buildXlsx(datasets) {
    const XLSX = lib("XLSX");
    const wb = XLSX.utils.book_new();
    const used = new Set();
    const names = [];
    datasets.forEach((ds) => {
      const name = uniqueSheetName(ds.name, used);
      names.push(name);
      XLSX.utils.book_append_sheet(wb, buildSheet(ds), name);
    });
    wb.Workbook = wb.Workbook || {};
    wb.Workbook.Names = names.map((n, i) => ({
      Name: "_xlnm.Print_Titles",
      Sheet: i,
      Ref: "'" + n.replace(/'/g, "''") + "'!$1:$1",
    }));
    wb.Props = { Title: "進行表まとめ", Author: "Runtime Board", CreatedDate: new Date() };
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array", cellStyles: true });
    return patchWorkbook(out);
  }

  // ---------------- PDF（Canvas に A4 横ページを描いて jsPDF に貼る） ----------------
  // jsPDF の標準フォントは日本語を含まず文字化け(豆腐)するため、ブラウザの日本語フォント
  // （Noto Sans JP → Yu Gothic → Meiryo → ヒラギノ…）で描画した画像を A4 横に配置する。
  const PG_W = 1123; // A4 横 @96dpi
  const PG_H = 794;
  const PG_SCALE = 3;
  const PG_MARGIN = 22;
  const PG_TITLE_H = 20;
  const PG_FOOT_H = 12;

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function ensureFonts(datasets) {
    if (!global.document || !document.fonts || !document.fonts.load) return;
    let text = "進行表";
    datasets.forEach((ds) => {
      ds.columns.forEach((c) => (text += c.label));
      ds.rows.forEach((r) => Object.keys(r.cells).forEach((k) => (text += str(r.cells[k]))));
    });
    text = Array.from(new Set(Array.from(text))).join("");
    try {
      await Promise.race([
        Promise.all([
          document.fonts.load('400 12px "Noto Sans JP"', text),
          document.fonts.load('700 12px "Noto Sans JP"', text),
        ]),
        sleep(5000),
      ]);
    } catch (e) {
      /* システムフォントにフォールバック */
    }
  }

  function makeCanvas() {
    const c = document.createElement("canvas");
    c.width = PG_W * PG_SCALE;
    c.height = PG_H * PG_SCALE;
    const ctx = c.getContext("2d");
    ctx.scale(PG_SCALE, PG_SCALE);
    ctx.textBaseline = "middle";
    return { canvas: c, ctx };
  }

  function wrapLines(ctx, text, maxW) {
    const out = [];
    str(text)
      .split("\n")
      .forEach((line) => {
        if (line === "") {
          out.push("");
          return;
        }
        let cur = "";
        for (const ch of line) {
          if (cur && ctx.measureText(cur + ch).width > maxW) {
            out.push(cur);
            cur = ch;
          } else cur += ch;
        }
        out.push(cur);
      });
    return out.length ? out : [""];
  }

  function layoutDataset(ds, ctx) {
    const usableW = PG_W - PG_MARGIN * 2;
    const padX = 3;
    const padY = 2.5;
    const cols = ds.columns;
    let fs = 11;
    let widths = null;
    let chosen = fs;
    for (fs = 11; fs >= 5.5; fs -= 0.5) {
      ctx.font = `400 ${fs}px ${PDF_FONT_STACK}`;
      const cap = usableW * 0.26;
      const w = cols.map((c) => {
        ctx.font = `700 ${fs}px ${PDF_FONT_STACK}`;
        let m = ctx.measureText(c.label).width;
        ctx.font = `400 ${fs}px ${PDF_FONT_STACK}`;
        ds.rows.forEach((row) => {
          if (row.kind === "block") return;
          str(row.cells[c.key])
            .split("\n")
            .forEach((l) => (m = Math.max(m, ctx.measureText(l).width)));
        });
        return Math.min(cap, m + padX * 2 + 2);
      });
      chosen = fs;
      widths = w;
      if (w.reduce((a, b) => a + b, 0) <= usableW) break;
    }
    fs = chosen;
    const sum = widths.reduce((a, b) => a + b, 0);
    // 収まらなければ比例縮小（折り返しで吸収）、余裕があれば最大1.6倍まで均等に広げる
    const factor = sum > usableW ? usableW / sum : Math.min(1.6, usableW / sum);
    widths = widths.map((w) => w * factor);
    const x0 = PG_MARGIN;
    const xs = [];
    let acc = x0;
    widths.forEach((w) => {
      xs.push(acc);
      acc += w;
    });
    const lineH = fs * 1.35;

    // 行の折り返し・高さ
    const headWrapped = cols.map((c, i) => {
      ctx.font = `700 ${fs}px ${PDF_FONT_STACK}`;
      return wrapLines(ctx, c.label, widths[i] - padX * 2);
    });
    const headH = Math.max(...headWrapped.map((l) => l.length)) * lineH + padY * 2;
    const rows = ds.rows.map((row) => {
      if (row.kind === "block") {
        ctx.font = `700 ${fs}px ${PDF_FONT_STACK}`;
        const lines = wrapLines(ctx, row.cells.title, usableW - padX * 2);
        return { row, lines, h: lines.length * lineH + padY * 2 + 2 };
      }
      ctx.font = `400 ${fs}px ${PDF_FONT_STACK}`;
      const wrapped = cols.map((c, i) => wrapLines(ctx, row.cells[c.key], widths[i] - padX * 2));
      const h = Math.max(...wrapped.map((l) => l.length)) * lineH + padY * 2;
      return { row, wrapped, h: Math.max(h, lineH + padY * 2) };
    });

    // ページ分割
    const top = PG_MARGIN + PG_TITLE_H;
    const bottom = PG_H - PG_MARGIN - PG_FOOT_H;
    const pages = [];
    let cur = [];
    let y = top + headH;
    rows.forEach((r) => {
      if (cur.length && y + r.h > bottom) {
        pages.push(cur);
        cur = [];
        y = top + headH;
      }
      cur.push(r);
      y += r.h;
    });
    pages.push(cur);
    return { fs, widths, xs, lineH, padX, padY, headWrapped, headH, pages, usableW };
  }

  function drawPage(ctx, ds, lay, pageRows, pageNo, pageTotal) {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PG_W, PG_H);
    ctx.textBaseline = "middle";
    // タイトル帯
    ctx.fillStyle = "#000000";
    ctx.font = `700 11px ${PDF_FONT_STACK}`;
    ctx.textAlign = "left";
    const sub = [ds.venue, ds.startTime ? "開始 " + ds.startTime : ""].filter(Boolean).join("　／　");
    ctx.fillText(ds.title + (sub ? "　" + sub : ""), PG_MARGIN, PG_MARGIN + PG_TITLE_H / 2 - 2);
    ctx.font = `400 9px ${PDF_FONT_STACK}`;
    ctx.textAlign = "right";
    ctx.fillText("出力 " + stamp() + "　" + pageNo + " / " + pageTotal, PG_W - PG_MARGIN, PG_MARGIN + PG_TITLE_H / 2 - 2);
    ctx.textAlign = "left";

    const cols = ds.columns;
    let y = PG_MARGIN + PG_TITLE_H;
    ctx.lineWidth = 0.5;
    ctx.strokeStyle = "#808080";

    // ヘッダー（毎ページ繰り返し）
    cols.forEach((c, i) => {
      ctx.fillStyle = "#D9E1F2";
      ctx.fillRect(lay.xs[i], y, lay.widths[i], lay.headH);
      ctx.strokeRect(lay.xs[i], y, lay.widths[i], lay.headH);
      ctx.fillStyle = "#000000";
      ctx.font = `700 ${lay.fs}px ${PDF_FONT_STACK}`;
      const lines = lay.headWrapped[i];
      const th = lines.length * lay.lineH;
      ctx.textAlign = "center";
      lines.forEach((l, li) => {
        ctx.fillText(l, lay.xs[i] + lay.widths[i] / 2, y + (lay.headH - th) / 2 + lay.lineH * (li + 0.5));
      });
      ctx.textAlign = "left";
    });
    y += lay.headH;

    pageRows.forEach((r) => {
      if (r.row.kind === "block") {
        ctx.fillStyle = "#E7E6E6";
        ctx.fillRect(PG_MARGIN, y, lay.usableW, r.h);
        ctx.strokeRect(PG_MARGIN, y, lay.usableW, r.h);
        const t = str(r.row.cells.title);
        ctx.fillStyle = isBlueText(t) ? "#" + BLUE : "#000000";
        ctx.font = `700 ${lay.fs}px ${PDF_FONT_STACK}`;
        const th = r.lines.length * lay.lineH;
        r.lines.forEach((l, li) => ctx.fillText(l, PG_MARGIN + lay.padX, y + (r.h - th) / 2 + lay.lineH * (li + 0.5)));
        y += r.h;
        return;
      }
      cols.forEach((c, i) => {
        if (r.row.kind === "mc") {
          ctx.fillStyle = "#F2F2F2";
          ctx.fillRect(lay.xs[i], y, lay.widths[i], r.h);
        }
        ctx.strokeRect(lay.xs[i], y, lay.widths[i], r.h);
        const lines = r.wrapped[i];
        const text = str(r.row.cells[c.key]);
        ctx.fillStyle = isBlueText(text) ? "#" + BLUE : "#000000";
        ctx.font = `400 ${lay.fs}px ${PDF_FONT_STACK}`;
        const th = lines.length * lay.lineH;
        const center = c.align === "center";
        ctx.textAlign = center ? "center" : "left";
        const tx = center ? lay.xs[i] + lay.widths[i] / 2 : lay.xs[i] + lay.padX;
        lines.forEach((l, li) => ctx.fillText(l, tx, y + (r.h - th) / 2 + lay.lineH * (li + 0.5)));
        ctx.textAlign = "left";
      });
      y += r.h;
    });
  }

  async function buildPdf(datasets) {
    const jsPDF = lib("jsPDF");
    await ensureFonts(datasets);
    const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
    let first = true;
    for (const ds of datasets) {
      const probe = makeCanvas();
      const lay = layoutDataset(ds, probe.ctx);
      for (let p = 0; p < lay.pages.length; p++) {
        const { canvas, ctx } = makeCanvas();
        drawPage(ctx, ds, lay, lay.pages[p], p + 1, lay.pages.length);
        if (!first) doc.addPage("a4", "landscape");
        first = false;
        doc.addImage(canvas.toDataURL("image/jpeg", 0.93), "JPEG", 0, 0, 297, 210, undefined, "FAST");
      }
    }
    return doc;
  }

  // ---------------- 公開：ダウンロード操作 ----------------
  let busy = false;
  async function run(label, fn) {
    if (busy) return;
    const ds = collectDatasets();
    if (!ds.some((d) => d.rows.length)) {
      toast("進行表が空です。イベントを追加してから出力してください");
      return;
    }
    busy = true;
    setButtonsDisabled(true);
    toast(label + "を作成中…");
    try {
      await fn(ds);
      toast(label + "を出力しました");
    } catch (e) {
      console.error(e);
      toast("出力に失敗しました: " + (e && e.message ? e.message : e));
    } finally {
      busy = false;
      setButtonsDisabled(false);
    }
  }

  function setButtonsDisabled(v) {
    document.querySelectorAll("[data-rb-export]").forEach((b) => (b.disabled = v));
  }

  // =====================================================================
  //  Excel 2フォーマット（詳細版 / 簡潔版）の出力・取込み
  //   詳細版: 「'26 本番 栄光の日 式典」進行表（2段結合ヘッダー）準拠
  //   簡潔版: 「S52期生大会 TT」タイムテーブル準拠
  // =====================================================================
  const FMT_KEY = "runtimeboard_xlsx_format";
  const FMT_LABEL = { detail: "詳細版", simple: "簡潔版" };
  const FILL = { head: "C9DAF8", grey: "EFEFEF", yellow: "FFF2CC", blue: "DDEBF7", headGrey: "CCCCCC" };

  /** 出力形式の選択ダイアログ。キャンセルで null */
  function chooseFormat(title) {
    return new Promise((resolve) => {
      const last = (function () { try { return localStorage.getItem(FMT_KEY) || "detail"; } catch (e) { return "detail"; } })();
      const el = document.createElement("div");
      el.className = "rb-fmt-modal";
      el.innerHTML = `<div class="rb-fmt-card" role="dialog" aria-modal="true">
        <strong>${title}：形式を選択</strong>
        <label class="opt"><input type="radio" name="rb-fmt" value="detail" ${last === "detail" ? "checked" : ""}/> 詳細版
          <small>2段結合ヘッダー（プログラム／メンバー／時間／緞帳／音響／照明／備考）。条件付きセル色つき。</small></label>
        <label class="opt"><input type="radio" name="rb-fmt" value="simple" ${last === "simple" ? "checked" : ""}/> 簡潔版
          <small>S52期生大会 TT 形式（当日入力・予定・差／団体名・代表者・内容・マイク・スタンド・照明演出・BGM・PJ）。</small></label>
        <div class="rb-fmt-actions"><button type="button" data-a="cancel">キャンセル</button><button type="button" class="primary" data-a="ok">出力する</button></div></div>`;
      document.body.appendChild(el);
      const done = (v) => { el.remove(); resolve(v); };
      el.addEventListener("click", (ev) => {
        const a = ev.target.dataset && ev.target.dataset.a;
        if (ev.target === el || a === "cancel") return done(null);
        if (a === "ok") {
          const v = el.querySelector('input[name="rb-fmt"]:checked').value;
          try { localStorage.setItem(FMT_KEY, v); } catch (e) {}
          done(v);
        }
      });
    });
  }

  // ---- 共通ヘルパー ----
  const secOfDay = (ms) => { const d = new Date(ms); return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds(); };
  const cellS = (o) => ({
    font: { name: XL_FONT, sz: XL_SZ, bold: !!o.bold, color: { rgb: o.color || "000000" } },
    fill: o.fill ? { patternType: "solid", fgColor: { rgb: o.fill }, bgColor: { rgb: o.fill } } : undefined,
    border: xlBorder(),
    alignment: { wrapText: true, vertical: "center", horizontal: o.align || "left" },
  });
  const sCell = (v, o) => ({ v: v == null ? "" : v, t: "s", z: "@", s: cellS(o || {}) });
  const nCell = (v, z, o) => ({ v, t: "n", z, s: cellS(o || {}) });

  function wsFinish(XLSX, ws, rows, cols, widths, rowsInfo, merges) {
    ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows - 1, c: cols - 1 } });
    ws["!cols"] = widths.map((w) => ({ wch: w }));
    ws["!rows"] = rowsInfo;
    if (merges.length) ws["!merges"] = merges;
    ws["!margins"] = { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 };
  }

  function lightCells(e, isMc) {
    // 戻り値: {inter,arena,stage,mic} それぞれ {v, fill}
    const hasMemo = !!str(e.memoLighting).trim();
    const inter = isMc
      ? { v: "司会", fill: FILL.grey }
      : e.lightIntermission || (hasMemo && /幕間/.test(e.memoLighting))
      ? { v: "あり", fill: FILL.yellow }
      : { v: "", fill: null };
    const arena = e.lightArena ? { v: "あり", fill: FILL.yellow } : { v: "なし", fill: FILL.grey };
    let stage;
    if (hasMemo) stage = { v: e.lightWork ? "照明指示／作業灯" : "照明指示", fill: FILL.blue };
    else if (e.lightWork) stage = { v: "作業灯", fill: FILL.yellow };
    else stage = { v: "なし", fill: FILL.grey };
    const micTxt = str(e.mic).trim();
    const mic = isMc ? { v: micTxt ? "司会\n" + micTxt : "司会", fill: FILL.grey } : { v: micTxt, fill: null };
    return { inter, arena, stage, mic };
  }

  // ---- 詳細版 ----
  function buildDetailSheet(state) {
    const XLSX = lib("XLSX");
    const Timer = RB.Timer;
    const sch = Timer.buildSchedule(state);
    const R = (r, c) => XLSX.utils.encode_cell({ r, c });
    const NC = 15;
    const ws = {};
    const merges = [];
    const widths = [30, 16, 8, 8, 6, 8, 18, 9, 8, 18, 16, 9, 9, 13, 32];
    const hs = cellS({ bold: true, fill: FILL.head, align: "center" });
    const top = ["プログラム", "メンバー", "時間", "", "", "所要時間", "団体の流れ", "緞帳（下手）", "", "音響", "", "照明", "", "", "備考"];
    const sub = ["", "", "予定", "本番", "遅延", "", "", "スクリーン", "緞帳", "音源", "マイク", "幕間", "アリーナ", "舞台", ""];
    for (let c = 0; c < NC; c++) {
      ws[R(0, c)] = { v: top[c], t: "s", s: hs };
      ws[R(1, c)] = { v: sub[c], t: "s", s: hs };
    }
    [0, 1, 5, 6, 14].forEach((c) => merges.push({ s: { r: 0, c }, e: { r: 1, c } }));
    merges.push({ s: { r: 0, c: 2 }, e: { r: 0, c: 4 } }, { s: { r: 0, c: 7 }, e: { r: 0, c: 8 } }, { s: { r: 0, c: 9 }, e: { r: 0, c: 10 } }, { s: { r: 0, c: 11 }, e: { r: 0, c: 13 } });
    const rowsInfo = [{ hpt: 20 }, { hpt: 20 }];
    const hasSec = state.events.some((e) => e.type !== "block" && sch.get(e.id) && secOfDay(sch.get(e.id).start) % 60);
    const tfmt = hasSec ? "h:mm:ss" : "h:mm";
    let r = 2;
    state.events.forEach((e) => {
      if (e.type === "block") {
        for (let c = 0; c < NC; c++) ws[R(r, c)] = sCell(c === 0 ? str(e.title) : "", { bold: true, fill: "E7E6E6" });
        merges.push({ s: { r, c: 0 }, e: { r, c: NC - 1 } });
        rowsInfo.push({ hpt: 22 });
        r++;
        return;
      }
      const isMc = e.type === "mc";
      const L = lightCells(e, isMc);
      const extra = [];
      if (str(e.note).trim()) extra.push(str(e.note).trim());
      if (str(e.memoKamite).trim()) extra.push("【上手】" + str(e.memoKamite).trim());
      if (str(e.memoLighting).trim()) extra.push("【照明】" + str(e.memoLighting).trim());
      const bikou = (e.skip ? "【スキップ】" : "") + extra.join("\n");
      const s = sch.get(e.id);
      const title = isMc ? str(e.title) || "司会" : str(e.title);
      const vals = [
        sCell(title, {}),
        sCell(str(e.presenter), {}),
        nCell(secOfDay(s.start) / 86400, tfmt, { align: "center" }),
        nCell(null, tfmt, { align: "center" }),
        { t: "n", f: `IF(D${r + 1}="","",ROUND((D${r + 1}-C${r + 1})*1440,0))`, v: "", z: "0", s: cellS({ align: "center", fill: "D1E0F9" }) },
        nCell((e.duration || 0) / 86400, "[m]:ss", { align: "center" }),
        sCell(isMc ? "" : str(e.subtitle), {}),
        sCell(e.screen ? "◯" : "", { align: "center" }),
        sCell(e.curtain === "up" ? "上げ" : e.curtain === "down" ? "下げ" : "", { align: "center" }),
        sCell(str(e.soundSource), {}),
        sCell(L.mic.v, { fill: L.mic.fill, align: "center" }),
        sCell(L.inter.v, { fill: L.inter.fill, align: "center" }),
        sCell(L.arena.v, { fill: L.arena.fill, align: "center" }),
        sCell(L.stage.v, { fill: L.stage.fill, align: "center" }),
        sCell(bikou, {}),
      ];
      vals[3] = { t: "z", s: cellS({ align: "center" }) }; // 本番は空欄（当日入力）
      vals.forEach((v, c) => (ws[R(r, c)] = v));
      let lines = 1;
      [[title, 30], [bikou, 32], [str(e.presenter), 16], [str(e.soundSource), 18], [vals[6].v, 18]].forEach(([t, w]) => (lines = Math.max(lines, countLines(t, w - 2))));
      rowsInfo.push({ hpt: Math.min(409, Math.max(24, lines * XL_LINE_PT + XL_ROW_BUF)) });
      r++;
    });
    wsFinish(XLSX, ws, r, NC, widths, rowsInfo, merges);
    return ws;
  }

  // ---- 簡潔版 ----
  function micCount(t) {
    t = str(t);
    const m = t.match(/(\d+)\s*本/);
    if (m) return parseInt(m[1], 10);
    return t.trim() ? 1 : 0;
  }
  function buildSimpleSheet(state) {
    const XLSX = lib("XLSX");
    const Timer = RB.Timer;
    const sch = Timer.buildSchedule(state);
    const R = (r, c) => XLSX.utils.encode_cell({ r, c });
    const NC = 14;
    const ws = {};
    const merges = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }, { s: { r: 0, c: 2 }, e: { r: 0, c: 3 } }];
    const widths = [8, 6, 8, 7, 4, 28, 20, 18, 7, 8, 9, 7, 7, 3];
    const gh = cellS({ bold: true, fill: FILL.headGrey, align: "center" });
    const plain = cellS({ bold: true, align: "center" });
    const h1 = ["当日入力", "", "予定", "", "", "団体名", "代表者", "内容", "マイク", "スタンド", "照明演出", "BGM", "PJ", ""];
    h1.forEach((t, c) => (ws[R(0, c)] = { v: t, t: "s", s: c >= 5 ? gh : plain }));
    const h2 = ["時刻", "差", "時刻", "所要", "", "式次第"];
    for (let c = 0; c < NC; c++) ws[R(1, c)] = { v: h2[c] || "", t: "s", s: c === 5 ? gh : plain };
    const rowsInfo = [{ hpt: 20 }, { hpt: 20 }];
    let r = 2;
    let lastTimeRow = -1;
    let prevWasMc = false;
    const putTimes = (e) => {
      const s = sch.get(e.id);
      const plan = secOfDay(s.start) / 86400;
      const dur = (e.duration || 0) / 86400;
      ws[R(r, 0)] = { t: "z", s: cellS({ align: "center" }) };
      ws[R(r, 1)] = { t: "n", f: `IF(A${r + 1}="","",ROUND((A${r + 1}-C${r + 1})*1440,0))`, v: "", z: "0", s: cellS({ align: "center" }) };
      if (lastTimeRow < 0) ws[R(r, 2)] = nCell(plan, "h:mm", { align: "center" });
      else ws[R(r, 2)] = { t: "n", f: `C${lastTimeRow + 1}+D${lastTimeRow + 1}`, v: plan, z: "h:mm", s: cellS({ align: "center" }) };
      ws[R(r, 3)] = nCell(dur, "[m]:ss", { align: "center" });
      lastTimeRow = r;
    };
    state.events.forEach((e) => {
      if (e.type === "block") return; // 見出しは簡潔版では省略
      const isMc = e.type === "mc";
      if (!isMc && prevWasMc) {
        const hh = ["", "", "", "", "", "団体名", "代表者", "内容", "マイク", "スタンド", "照明演出", "BGM", "PJ", ""];
        for (let c = 0; c < NC; c++) ws[R(r, c)] = { v: hh[c], t: "s", s: c >= 4 ? gh : cellS({}) };
        rowsInfo.push({ hpt: 18 });
        r++;
      }
      putTimes(e);
      const idx = state.events.filter((x) => x.type === "event");
      if (isMc) {
        ws[R(r, 4)] = sCell("★", { align: "center" });
        ws[R(r, 5)] = sCell(str(e.title) || "司会", {});
        ws[R(r, 6)] = sCell(str(e.presenter) ? "司会：" + str(e.presenter) : "", {});
        for (let c = 7; c < NC; c++) ws[R(r, c)] = sCell("", {});
      } else {
        const n = idx.indexOf(e) + 1;
        const mic = str(e.mic);
        ws[R(r, 4)] = nCell(n, "0", { align: "center" });
        ws[R(r, 5)] = sCell(str(e.title), {});
        ws[R(r, 6)] = sCell(str(e.presenter), {});
        ws[R(r, 7)] = sCell(str(e.subtitle) || str(e.note), {});
        ws[R(r, 8)] = nCell(micCount(mic), "0", { align: "center" });
        ws[R(r, 9)] = sCell(/スタンド/.test(mic) ? "あり" : "なし", { align: "center" });
        ws[R(r, 10)] = sCell(e.lightArena || str(e.memoLighting).trim() ? "あり" : "なし", { align: "center" });
        ws[R(r, 11)] = sCell(str(e.soundSource).trim() ? "あり" : "なし", { align: "center" });
        ws[R(r, 12)] = sCell(e.screen ? "あり" : "なし", { align: "center" });
        ws[R(r, 13)] = sCell("", {});
      }
      rowsInfo.push({ hpt: Math.max(20, countLines(str(e.title), 26) * XL_LINE_PT + 6) });
      prevWasMc = isMc;
      r++;
    });
    wsFinish(XLSX, ws, r, NC, widths, rowsInfo, merges);
    return ws;
  }

  async function buildFormatXlsx(fmt) {
    const XLSX = lib("XLSX");
    const state = RB.Store.getState();
    const wb = XLSX.utils.book_new();
    const name = ((state.project && state.project.title) || "進行表").replace(/[\\/?*\[\]:]/g, " ").slice(0, 28) || "進行表";
    const ws = fmt === "simple" ? buildSimpleSheet(state) : buildDetailSheet(state);
    XLSX.utils.book_append_sheet(wb, ws, fmt === "simple" ? "TT" : name);
    const hdr = fmt === "simple" ? 2 : 2;
    wb.Workbook = { Names: [{ Name: "_xlnm.Print_Titles", Sheet: 0, Ref: `'${fmt === "simple" ? "TT" : name.replace(/'/g, "''")}'!$1:$${hdr}` }] };
    wb.Props = { Title: "進行表(" + FMT_LABEL[fmt] + ")", Author: "Runtime Board", CreatedDate: new Date() };
    const out = XLSX.write(wb, { bookType: "xlsx", type: "array", cellStyles: true });
    return patchWorkbook(out, hdr);
  }

  // ---- 取込み（詳細版 / 簡潔版 / 自動判定） ----
  function toSec(v, asDuration) {
    if (v == null || v === "") return null;
    if (typeof v === "number") return v < 1 ? Math.round(v * 86400) : Math.round(v * 60);
    const t = str(v).trim();
    let m = t.match(/^(\d{1,2}):(\d{2}):(\d{2})$/);
    if (m) return +m[1] * 3600 + +m[2] * 60 + +m[3];
    m = t.match(/^(\d{1,3}):(\d{2})$/);
    if (m) return asDuration ? +m[1] * 60 + +m[2] : +m[1] * 3600 + +m[2] * 60;
    if (/^\d+$/.test(t)) return asDuration ? +t * 60 : null;
    return null;
  }
  const hhmm = (sec) => String(Math.floor(sec / 3600)).padStart(2, "0") + ":" + String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
  const T = (v) => str(v).replace(/\u3000/g, " ").trim();
  const isOn = (t) => !!T(t) && !/^(なし|無|×|✕|-|ー|0|no|false)$/i.test(T(t));

  function detectFormat(grid) {
    const flat = grid.slice(0, 12).map((r) => r.map(T));
    if (flat.some((r) => r.includes("プログラム") && r.includes("メンバー"))) return "detail";
    if (flat.some((r) => r.includes("式次第") || (r.includes("団体名") && r.includes("代表者")))) return "simple";
    return null;
  }

  function parseDetailGrid(name, grid) {
    const hi = grid.findIndex((r) => r.map(T).includes("プログラム") && r.map(T).includes("メンバー"));
    if (hi < 0) return null;
    const A = grid[hi].map(T);
    const B = (grid[hi + 1] || []).map(T);
    const n = Math.max(A.length, B.length);
    const col = {};
    let cur = "";
    for (let c = 0; c < n; c++) {
      if (A[c]) cur = A[c];
      const a = A[c] || (B[c] ? cur : "");
      const b = B[c];
      let k = null;
      if (b === "予定") k = "plan";
      else if (b === "本番") k = "actual";
      else if (b === "遅延") k = "delay";
      else if (b === "スクリーン") k = "screen";
      else if (b === "緞帳") k = "curtain";
      else if (b === "音源") k = "src";
      else if (b === "マイク") k = "mic";
      else if (b === "幕間") k = "inter";
      else if (b === "アリーナ") k = "arena";
      else if (b === "舞台") k = "stage";
      else if (!b && a === "プログラム") k = "title";
      else if (!b && a === "メンバー") k = "member";
      else if (!b && (a === "時間" || a === "所要時間")) k = "dur";
      else if (!b && a === "団体の流れ") k = "flow";
      else if (!b && a === "備考") k = "note";
      if (k && col[k] == null) col[k] = c;
    }
    const get = (r, k) => (col[k] == null ? "" : r[col[k]]);
    const events = [];
    let startTime = null;
    grid.slice(hi + 2).forEach((r) => {
      const title = T(get(r, "title"));
      const anyOther = Object.keys(col).some((k) => k !== "title" && T(get(r, k)) !== "");
      if (!title && !anyOther) return;
      if (!title) return;
      if (!anyOther) { events.push({ type: "block", title }); return; }
      const plan = toSec(get(r, "plan"), false);
      if (plan != null && !startTime) startTime = hhmm(plan);
      const isMc = /^司会/.test(title);
      const e = {
        type: isMc ? "mc" : "event",
        title: title.replace(/\n/g, " "),
        presenter: T(get(r, "member")),
        subtitle: T(get(r, "flow")),
        duration: toSec(get(r, "dur"), true) || 0,
        colour: isMc ? "#6b7684" : "#58a6ff",
        screen: isOn(get(r, "screen")),
        curtain: /上|あげ/.test(T(get(r, "curtain"))) ? "up" : /下|おろ/.test(T(get(r, "curtain"))) ? "down" : "none",
        soundSource: T(get(r, "src")),
        lightIntermission: isOn(get(r, "inter")) && !/^司会/.test(T(get(r, "inter"))),
        lightArena: isOn(get(r, "arena")),
        lightWork: /作業灯/.test(T(get(r, "stage"))),
        note: "", memoKamite: "", memoLighting: "", mic: "",
      };
      const micT = T(get(r, "mic"));
      e.mic = /^司会/.test(micT) ? micT.replace(/^司会\s*/, "") : micT;
      const bk = str(get(r, "note"));
      const parts = bk.split(/【(上手|照明)】/);
      e.note = T(parts[0]).replace(/^【スキップ】/, "");
      if (/^【スキップ】/.test(T(parts[0]))) e.skip = true;
      for (let i = 1; i < parts.length; i += 2) (parts[i] === "上手" ? (e.memoKamite = T(parts[i + 1])) : (e.memoLighting = T(parts[i + 1])));
      if (!e.memoLighting && /照明指示/.test(T(get(r, "stage")))) e.memoLighting = "照明指示";
      if (isMc && !e.title) e.title = "司会";
      events.push(e);
    });
    return { name, events, project: { title: name, startTime: startTime || undefined } };
  }

  function parseSimpleGrid(name, grid) {
    const hi = grid.findIndex((r) => r.map(T).includes("式次第") || r.map(T).includes("団体名"));
    if (hi < 0) return null;
    // 見出しの「団体名」列を基準に相対位置で読む
    const nameRow = grid.findIndex((r) => r.map(T).includes("団体名"));
    const f = grid[nameRow].map(T).indexOf("団体名");
    const sub = (grid[nameRow + 1] || grid[nameRow]).map(T);
    let durCol = grid.slice(0, 3).map((r) => r.map(T).indexOf("所要")).find((i) => i >= 0);
    if (durCol == null || durCol < 0) durCol = f - 2;
    const planCol = durCol - 1;
    const events = [];
    let startTime = null;
    grid.slice(Math.max(hi, nameRow) + 1).forEach((r) => {
      const title = T(r[f]);
      if (!title && !T(r[f - 1])) return;
      if (title === "団体名" || title === "式次第") return;
      const plan = toSec(r[planCol], false);
      if (plan != null && !startTime) startTime = hhmm(plan);
      const dur = toSec(r[durCol], true) || 0;
      const mark = T(r[f - 1]);
      const rep = T(r[f + 1]);
      if (mark === "★" || /^司会/.test(rep) || /^in\s*out$/i.test(title)) {
        events.push({ type: "mc", title: title || "司会", presenter: rep.replace(/^司会[:：]?\s*/, ""), duration: dur, colour: "#6b7684" });
        return;
      }
      const mic = parseInt(T(r[f + 3]), 10) || 0;
      const stand = isOn(r[f + 4]);
      const e = {
        type: "event", title, presenter: rep, subtitle: T(r[f + 2]), duration: dur, colour: "#58a6ff",
        mic: mic || stand ? `${stand ? "スタンド" : ""}マイク${mic ? mic + "本" : ""}` : "",
        memoLighting: isOn(r[f + 5]) ? "照明演出" + T(r[f + 5]) : "",
        lightArena: isOn(r[f + 5]),
        soundSource: isOn(r[f + 6]) ? "BGM" : "",
        screen: isOn(r[f + 7]),
      };
      events.push(e);
    });
    return { name, events, project: { title: name, startTime: startTime || undefined } };
  }

  /** xlsx のシートを指定形式で解釈。形式が無い／不一致なら null */
  function parseFormatSheet(name, grid, fmt) {
    const f = fmt === "auto" ? detectFormat(grid) : fmt;
    if (f === "detail") return parseDetailGrid(name, grid);
    if (f === "simple") return parseSimpleGrid(name, grid);
    return null;
  }

  const Export = {
    buildDataset,
    collectDatasets,
    buildXlsx,
    buildPdf,
    parseTable,
    rowsToEvents,
    CORE_COLS,
    async toXlsx() {
      const fmt = await chooseFormat("Excel出力");
      if (!fmt) return;
      return run("Excel（" + FMT_LABEL[fmt] + "）", async () => {
        const buf = await buildFormatXlsx(fmt);
        download(
          new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }),
          "進行表_" + FMT_LABEL[fmt] + ".xlsx"
        );
      });
    },
    toPdf() {
      return run("印刷用PDF", async (ds) => {
        const doc = await buildPdf(ds);
        download(doc.output("blob"), "進行表.pdf");
      });
    },
    async toZip() {
      const fmt = await chooseFormat("一括ZIP（Excelの形式）");
      if (!fmt) return;
      return run("一括ZIP", async (ds) => {
        const JSZip = lib("JSZip");
        const xlsx = await buildFormatXlsx(fmt);
        const pdf = (await buildPdf(ds)).output("arraybuffer");
        const zip = new JSZip();
        zip.file("進行表_" + FMT_LABEL[fmt] + ".xlsx", xlsx);
        zip.file("進行表.pdf", pdf);
        const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
        download(blob, "rundown_export.zip");
      });
    },
  };

  // ---------------- 取込み：CSV/TSV/JSON/xlsx → 表データ ----------------
  function parseDelimited(text) {
    text = str(text).replace(/^\uFEFF/, "");
    const firstLine = text.split("\n", 1)[0] || "";
    const delim = firstLine.includes("\t") ? "\t" : ",";
    const rows = [];
    let row = [];
    let cell = "";
    let inQ = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQ) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else inQ = false;
        } else cell += ch;
      } else if (ch === '"' && cell === "") inQ = true;
      else if (ch === delim) {
        row.push(cell);
        cell = "";
      } else if (ch === "\n") {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = "";
      } else cell += ch;
    }
    if (cell !== "" || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows.filter((r) => r.some((c) => str(c).trim() !== ""));
  }

  /** 2次元配列（1行目=見出し）→ 取込みシート {name, headers, rows} */
  function gridToSheet(name, grid) {
    grid = grid.filter((r) => r.some((c) => str(c).trim() !== ""));
    if (!grid.length) return null;
    // 見出し行: 既知の見出しを最も多く含む行（先頭5行以内）
    let hi = 0;
    let best = -1;
    grid.slice(0, 5).forEach((r, i) => {
      const score = r.filter((c) => ALIAS_MAP[normHead(c)]).length;
      if (score > best) {
        best = score;
        hi = i;
      }
    });
    const headers = grid[hi].map((h) => str(h).trim());
    const rows = grid.slice(hi + 1).map((r) => headers.map((_, i) => str(r[i]).trim()));
    return { name, headers, rows };
  }

  function expandMerges(ws) {
    const XLSX = lib("XLSX");
    (ws["!merges"] || []).forEach((m) => {
      const src = ws[XLSX.utils.encode_cell(m.s)];
      if (!src) return;
      for (let r = m.s.r; r <= m.e.r; r++)
        for (let c = m.s.c; c <= m.e.c; c++) {
          const a = XLSX.utils.encode_cell({ r, c });
          if (!ws[a]) ws[a] = Object.assign({}, src); // 結合セルの値を各行へ補完・展開
        }
    });
  }

  async function parseTable(input) {
    // input: { text } | { file }
    const sheets = [];
    if (input.file) {
      const f = input.file;
      if (/\.(xlsx|xlsm|xls)$/i.test(f.name)) {
        const XLSX = lib("XLSX");
        const wb = XLSX.read(await f.arrayBuffer(), { type: "array" });
        wb.SheetNames.forEach((n) => {
          const ws = wb.Sheets[n];
          expandMerges(ws);
          const fmtGrid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: "" });
          const fs = input.fmt && input.fmt !== "generic" ? parseFormatSheet(n, fmtGrid, input.fmt) : null;
          if (fs) { sheets.push(fs); return; }
          const grid = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" });
          const s = gridToSheet(n, grid);
          if (s) sheets.push(s);
        });
        return sheets;
      }
      input = { text: await f.text(), name: f.name.replace(/\.[^.]+$/, "") };
    }
    const text = str(input.text).trim();
    if (!text) return sheets;
    if (/^[\[{]/.test(text)) {
      const j = JSON.parse(text);
      const list = Array.isArray(j) ? j : j.sheets || [j];
      const objRows = list.length && list.every((x) => x && typeof x === "object" && !Array.isArray(x) && !x.rows && !x.events);
      if (Array.isArray(j) && objRows) {
        const headers = Array.from(new Set(j.flatMap((o) => Object.keys(o))));
        sheets.push({ name: input.name || "取込み", headers, rows: j.map((o) => headers.map((h) => str(o[h]).trim())) });
        return sheets;
      }
      list.forEach((x, i) => {
        if (x && Array.isArray(x.events)) sheets.push({ name: (x.project && x.project.title) || "取込み" + (i + 1), events: x.events, project: x.project });
        else if (x && Array.isArray(x.rows) && Array.isArray(x.headers)) sheets.push({ name: x.name || "取込み" + (i + 1), headers: x.headers, rows: x.rows.map((r) => r.map((c) => str(c))) });
        else if (x && Array.isArray(x.rows) && Array.isArray(x.columns))
          sheets.push({ name: x.name || "取込み" + (i + 1), headers: x.columns.map((c) => c.label), rows: x.rows.map((r) => x.columns.map((c) => str((r.cells || r)[c.key]))) });
      });
      return sheets;
    }
    const s = gridToSheet(input.name || "取込み", parseDelimited(text));
    if (s) sheets.push(s);
    return sheets;
  }

  const FALSY = /^(×|✕|x|off|false|0|-|ー|なし|無|no)$/i;

  function parseDuration(t) {
    t = str(t).trim();
    if (!t) return { sec: 0, raw: "" };
    if (/^\d+$/.test(t)) return { sec: parseInt(t, 10), raw: "" };
    if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(t)) return { sec: RB.Util.parseMMSS(t), raw: "" };
    return { sec: 0, raw: t }; // [判読不可] など → 推測せず原文を保持
  }

  /** 取込みシート → イベント配列（RB.Store.uid を使用）。判読不能な箇所は [判読不可] のまま保持 */
  function rowsToEvents(sheet) {
    const uid = RB.Store.uid;
    if (sheet.events) return { events: sheet.events.map((e) => Object.assign({ id: uid() }, e)), startTime: sheet.project && sheet.project.startTime };
    const keys = sheet.headers.map((h) => ALIAS_MAP[normHead(h)] || null);
    const events = [];
    let startTime = null;
    sheet.rows.forEach((cells) => {
      const v = {};
      const extra = {};
      let nonEmpty = 0;
      cells.forEach((cell, i) => {
        const t = str(cell).trim();
        if (!t) return;
        nonEmpty++;
        const k = keys[i];
        if (k) v[k] = v[k] ? v[k] + "\n" + t : t;
        else if (sheet.headers[i]) extra[sheet.headers[i]] = t;
      });
      if (!nonEmpty) return;
      const only = Object.keys(v).length === 1 && !Object.keys(extra).length;
      if (v.type === "見出し" || v.type === "block" || (only && v.title && !v.cue)) {
        events.push({ id: uid("b"), type: "block", title: v.title || "" });
        return;
      }
      const isMc = v.cue === "-" || v.type === "司会" || v.type === "mc";
      const dur = parseDuration(v.t_dur);
      if (dur.raw) extra["時間_所要時間(原文)"] = dur.raw;
      if (!startTime && v.t_plan && /^\d{1,2}:\d{2}/.test(v.t_plan)) startTime = v.t_plan.slice(0, 5).padStart(5, "0");
      const e = {
        id: uid(isMc ? "mc" : "e"),
        type: isMc ? "mc" : "event",
        title: v.title || "",
        subtitle: v.subtitle || "",
        presenter: v.presenter || "",
        note: v.note || "",
        duration: dur.sec,
        colour: isMc ? "#6b7684" : "#58a6ff",
        curtain: /上/.test(v.curtain || "") ? "up" : /下/.test(v.curtain || "") ? "down" : "none",
        memoKamite: v.kamite || "",
        soundSource: v.s_src || "",
        mic: v.s_mic || "",
        memoLighting: v.l_memo || "",
      };
      const flag = (key, label, target) => {
        const t = v[key];
        if (!t) return false;
        const sym = /^(○|◯|〇|●|✓|✔|on|true|1|yes|はい)$/i.test(t);
        if (!sym && !FALSY.test(t)) e[target] = (e[target] ? e[target] + "\n" : "") + label + ": " + t; // 原文を失わない
        return !FALSY.test(t);
      };
      e.lightIntermission = flag("l_inter", "幕間", "memoLighting");
      e.lightArena = flag("l_arena", "アリーナ", "memoLighting");
      e.lightWork = flag("l_work", "作業灯", "memoLighting");
      e.groupMc = flag("s_mc", "司会", "mic");
      if (v.t_actual) e.actualTime = v.t_actual;
      if (v.t_delay) e.delay = v.t_delay;
      if (Object.keys(extra).length) e.extra = extra;
      events.push(e);
    });
    return { events, startTime };
  }

  // ---------------- 取込みモーダル ----------------
  let modal = null;

  function ensureModal() {
    if (modal) return modal;
    const el = document.createElement("div");
    el.id = "rb-exp-modal";
    el.className = "rb-exp-modal";
    el.hidden = true;
    el.innerHTML = `
      <div class="rb-exp-card" role="dialog" aria-modal="true" aria-label="表データの取込み">
        <div class="rb-exp-head"><strong>表データの取込み</strong><button type="button" data-x="close" title="閉じる">✕</button></div>
        <p class="rb-exp-note">CSV / TSV / JSON を貼り付けるか、ファイル（.xlsx .csv .tsv .json）を選択してください。
          画像・PDFの進行表は、AIなどで「表をCSVに変換（判読不能な箇所は <code>[判読不可]</code>、不明点は末尾に <code>(要確認)</code>）」してから貼り付けます。</p>
        <textarea data-x="text" rows="8" placeholder="キュー,タイトル,時間_所要時間,..."></textarea>
        <div class="rb-exp-row">
          <input type="file" data-x="file" accept=".xlsx,.xlsm,.xls,.csv,.tsv,.json,.txt" />
          <button type="button" data-x="copy-head">見出し行をコピー</button>
        </div>
        <div class="rb-exp-row rb-exp-fmt">
          <span>Excelの形式：</span>
          <label><input type="radio" name="rb-exp-fmt" value="auto" checked /> 自動判定</label>
          <label><input type="radio" name="rb-exp-fmt" value="detail" /> 詳細版</label>
          <label><input type="radio" name="rb-exp-fmt" value="simple" /> 簡潔版</label>
        </div>
        <div class="rb-exp-row rb-exp-modes">
          <label><input type="radio" name="rb-exp-mode" value="append" checked /> 現在の進行表の末尾に追加</label>
          <label><input type="radio" name="rb-exp-mode" value="replace" /> 現在の進行表を置き換え</label>
          <label><input type="radio" name="rb-exp-mode" value="sheet" /> 出力用の別シートとして保管</label>
        </div>
        <div class="rb-exp-stored" data-x="stored"></div>
        <div class="rb-exp-row rb-exp-actions">
          <button type="button" class="primary" data-x="go">取り込む</button>
          <button type="button" data-x="close">キャンセル</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    el.addEventListener("click", async (ev) => {
      const t = ev.target;
      if (t === el || (t.dataset && t.dataset.x === "close")) return close();
      const del = t.closest && t.closest("[data-del-sheet]");
      if (del) {
        const list = loadStoredSheets();
        list.splice(parseInt(del.dataset.delSheet, 10), 1);
        saveStoredSheets(list);
        return renderStored();
      }
      if (t.dataset && t.dataset.x === "copy-head") {
        const head = CORE_COLS.map((c) => c.label).join(",");
        try {
          await navigator.clipboard.writeText(head);
          toast("見出し行をコピーしました");
        } catch (e) {
          el.querySelector('[data-x="text"]').value = head + "\n";
        }
        return;
      }
      if (t.dataset && t.dataset.x === "go") await doImport();
    });
    document.addEventListener("keydown", (ev) => {
      if (ev.key === "Escape" && !el.hidden) close();
    });
    modal = el;
    return el;
  }

  function renderStored() {
    const box = modal.querySelector('[data-x="stored"]');
    const list = loadStoredSheets();
    box.innerHTML = list.length
      ? "<div>保管中の別シート（出力時に追加されます）</div>" +
        list
          .map(
            (s, i) =>
              `<div class="rb-exp-stored-item"><span></span><button type="button" data-del-sheet="${i}">削除</button></div>`
          )
          .join("")
      : "";
    box.querySelectorAll(".rb-exp-stored-item span").forEach((sp, i) => (sp.textContent = `${list[i].name}（${list[i].rows.length}行）`));
  }

  function openImport() {
    const el = ensureModal();
    renderStored();
    el.hidden = false;
    el.querySelector('[data-x="text"]').focus();
  }
  function close() {
    if (modal) modal.hidden = true;
  }

  async function doImport() {
    const el = modal;
    const text = el.querySelector('[data-x="text"]').value;
    const file = el.querySelector('[data-x="file"]').files[0];
    const mode = el.querySelector('input[name="rb-exp-mode"]:checked').value;
    let sheets;
    try {
      const fmt = el.querySelector('input[name="rb-exp-fmt"]:checked').value;
      sheets = await parseTable(file ? { file, fmt } : { text });
    } catch (e) {
      toast("読み込みに失敗しました: " + (e && e.message ? e.message : e));
      return;
    }
    if (!sheets.length) {
      toast("取り込めるデータが見つかりません");
      return;
    }
    const Store = RB.Store;
    if (mode === "sheet") {
      const list = loadStoredSheets();
      sheets.forEach((s) => {
        const evs = rowsToEvents(s).events;
        const tmp = { project: { title: s.name, venue: "", startTime: "00:00" }, events: evs.map((e) => Object.assign({ skip: false }, e)) };
        list.push(buildDataset(tmp, s.name));
      });
      saveStoredSheets(list);
      toast(`${sheets.length} シートを別シートとして保管しました`);
      close();
      return;
    }
    const all = [];
    let startTime = null;
    sheets.forEach((s) => {
      const r = rowsToEvents(s);
      if (sheets.length > 1) all.push({ id: Store.uid("b"), type: "block", title: s.name });
      all.push(...r.events);
      if (!startTime && r.startTime) startTime = r.startTime;
    });
    if (mode === "replace" && !confirm("現在の進行表を取り込んだ内容で置き換えますか？（元に戻せません）")) return;
    const next = JSON.parse(JSON.stringify(Store.getState()));
    if (mode === "replace") {
      next.events = all;
      if (startTime) next.project.startTime = startTime;
      Object.assign(next.playback, { state: "stop", loadedId: null, startedAt: null, elapsedBeforeStart: 0, addedTime: 0, action: "stop" });
    } else {
      next.events = next.events.concat(all);
    }
    Store.replaceAll(next);
    toast(`${all.length} 行を取り込みました`);
    close();
  }

  // ---------------- ボタン連携 ----------------
  function bind() {
    const map = {
      "btn-export-xlsx": () => Export.toXlsx(),
      "btn-export-pdf": () => Export.toPdf(),
      "btn-export-zip": () => Export.toZip(),
      "btn-import-table": () => openImport(),
    };
    Object.keys(map).forEach((id) => {
      const b = document.getElementById(id);
      if (b) {
        if (id !== "btn-import-table") b.setAttribute("data-rb-export", "1");
        b.addEventListener("click", map[id]);
      }
    });
  }

  Export.openImport = openImport;
  Export.formats = { buildFormatXlsx, parseFormatSheet, detectFormat };
  RB.Export = Export;
  if (global.document) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", bind);
    else bind();
  }
})(window);
