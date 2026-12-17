/* ===========================================================
   stage-images.js — 机上リハ用「舞台状態 8パターン」画像
   -----------------------------------------------------------
   緞帳 × 司会 × アリーナ = 2 × 2 × 2 = 8 通りのコード（3桁）で管理する。
     桁の並び : [緞帳][司会][アリーナ]   1 = 有 / 0 = 無
       緞帳 1 = 閉（有） / 0 = 開（無）
       司会 1 = 演台＋司会者あり / 0 = なし
       アリーナ 1 = 明転（点灯） / 0 = 暗転（消灯）
     例) 111 = 緞帳閉・司会あり・明転   011 = 緞帳開・司会あり・明転
         000 = 緞帳開・司会なし・暗転

   画像の優先順位
     1. img/stage/<code>.png または .jpg があればそれを使う（自前の画像で差し替え可）
     2. 無ければ、このファイルが生成する SVG イラスト（Data URI）を使う
   =========================================================== */

(function (global) {
  "use strict";
  const RB = (global.RB = global.RB || {});

  /** 差し替え用画像フォルダと拡張子（先に見つかったものを採用） */
  const IMAGE_DIR = "img/stage/";
  const IMAGE_EXTS = ["png", "jpg"];

  const CODES = ["000", "001", "010", "011", "100", "101", "110", "111"];

  function codeOf(st) {
    return `${st.curtain ? 1 : 0}${st.host ? 1 : 0}${st.light ? 1 : 0}`;
  }

  function stateOf(code) {
    return { curtain: code[0] === "1", host: code[1] === "1", light: code[2] === "1" };
  }

  function labelsOf(st) {
    return {
      curtain: st.curtain ? "有（閉）" : "無（開）",
      host: st.host ? "有" : "無",
      light: st.light ? "有（明転）" : "無（暗転）",
    };
  }

  // ---------------------------------------------------------
  // SVG 生成
  // ---------------------------------------------------------
  function buildSVG(st) {
    const c = !!st.curtain;
    const h = !!st.host;
    const l = !!st.light;
    const code = codeOf(st);

    const defs = `
    <defs>
      <linearGradient id="gWall" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#3a2f29"/><stop offset="1" stop-color="#18120f"/>
      </linearGradient>
      <linearGradient id="gGold" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#f6e1a0"/><stop offset=".5" stop-color="#c9a24a"/><stop offset="1" stop-color="#7d5c1c"/>
      </linearGradient>
      <linearGradient id="gCyc" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#5d7fb8"/><stop offset="1" stop-color="#c3d7f1"/>
      </linearGradient>
      <linearGradient id="gStageFloor" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#a9794a"/><stop offset="1" stop-color="#7c5431"/>
      </linearGradient>
      <linearGradient id="gApron" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#9c6d41"/><stop offset="1" stop-color="#d1a06f"/>
      </linearGradient>
      <linearGradient id="gFold" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#4a0912"/><stop offset=".5" stop-color="#b8212f"/><stop offset="1" stop-color="#4a0912"/>
      </linearGradient>
      <linearGradient id="gCurtainShade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#000" stop-opacity=".55"/><stop offset=".35" stop-color="#000" stop-opacity="0"/>
        <stop offset="1" stop-color="#000" stop-opacity=".25"/>
      </linearGradient>
      <linearGradient id="gValance" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#c42a39"/><stop offset="1" stop-color="#7a111c"/>
      </linearGradient>
      <linearGradient id="gBeam" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#fff6c8" stop-opacity=".55"/><stop offset="1" stop-color="#fff6c8" stop-opacity="0"/>
      </linearGradient>
      <linearGradient id="gWood" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#6b4526"/><stop offset=".5" stop-color="#8a5c33"/><stop offset="1" stop-color="#5a381d"/>
      </linearGradient>
      <radialGradient id="gSpot" cx=".5" cy=".5" r=".5">
        <stop offset="0" stop-color="#fff3b0" stop-opacity=".9"/><stop offset="1" stop-color="#fff3b0" stop-opacity="0"/>
      </radialGradient>
      <clipPath id="cpOpen"><rect x="160" y="70" width="960" height="400"/></clipPath>
      <clipPath id="cpDrapeL"><polygon points="160,70 345,70 305,200 272,340 248,470 160,470"/></clipPath>
      <clipPath id="cpDrapeR"><polygon points="1120,70 935,70 975,200 1008,340 1032,470 1120,470"/></clipPath>
      <filter id="fBlur" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
    </defs>`;

    let s = "";

    // 1) 客席側の壁・天井
    s += `<rect width="1280" height="720" fill="url(#gWall)"/>`;
    s += `<rect width="1280" height="70" fill="#0d0a09"/>`;
    for (let i = 0; i < 4; i++) {
      s += `<rect x="${14 + i * 38}" y="90" width="22" height="370" fill="#000" opacity=".16"/>`;
      s += `<rect x="${1128 + i * 38}" y="90" width="22" height="370" fill="#000" opacity=".16"/>`;
    }

    // 2) 開口部の内側（ホリゾント＋舞台床）
    s += `<g clip-path="url(#cpOpen)">`;
    s += `<rect x="160" y="70" width="960" height="280" fill="url(#gCyc)"/>`;
    s += `<ellipse cx="640" cy="330" rx="420" ry="90" fill="#fff" opacity=".18"/>`;
    s += `<rect x="160" y="340" width="960" height="130" fill="url(#gStageFloor)"/>`;
    for (let i = 0; i < 12; i++) {
      const xb = 160 + i * 80 + 40;
      const xt = 640 + (xb - 640) * 0.74;
      s += `<line x1="${xt}" y1="340" x2="${xb}" y2="470" stroke="#3a2412" stroke-opacity=".35" stroke-width="1.5"/>`;
    }
    [352, 368, 388, 414, 446].forEach((y) => {
      s += `<line x1="160" y1="${y}" x2="1120" y2="${y}" stroke="#3a2412" stroke-opacity=".3" stroke-width="1.5"/>`;
    });
    s += `</g>`;

    // 3) 客席側へせり出した前舞台（アプロン）
    s += `<rect x="0" y="470" width="1280" height="250" fill="url(#gApron)"/>`;
    [492, 520, 554, 596, 648, 706].forEach((y) => {
      s += `<line x1="0" y1="${y}" x2="1280" y2="${y}" stroke="#4a2c14" stroke-opacity=".38" stroke-width="2"/>`;
    });
    for (let i = -2; i < 16; i++) {
      const xb = i * 100 + 20;
      const xt = 640 + (xb - 640) * 0.62;
      s += `<line x1="${xt}" y1="470" x2="${xb}" y2="720" stroke="#4a2c14" stroke-opacity=".3" stroke-width="2"/>`;
    }
    s += `<rect x="0" y="470" width="1280" height="14" fill="#000" opacity=".4"/>`;

    // 4) 緞帳
    if (c) {
      // 閉：全面を覆う
      s += `<g clip-path="url(#cpOpen)">`;
      for (let i = 0; i < 24; i++) s += `<rect x="${160 + i * 40}" y="70" width="40" height="400" fill="url(#gFold)"/>`;
      s += `<rect x="160" y="70" width="960" height="400" fill="url(#gCurtainShade)"/>`;
      s += `<line x1="640" y1="70" x2="640" y2="470" stroke="#2a0409" stroke-width="3" opacity=".7"/>`;
      s += `<rect x="160" y="446" width="960" height="24" fill="#3a0710"/>`;
      s += `<rect x="160" y="444" width="960" height="4" fill="url(#gGold)"/>`;
      for (let i = 0; i < 48; i++) s += `<circle cx="${172 + i * 20}" cy="458" r="3" fill="#d9b25a"/>`;
      s += `</g>`;
    } else {
      // 開：左右にまとめる
      s += `<g clip-path="url(#cpDrapeL)">`;
      for (let i = 0; i < 7; i++) s += `<rect x="${160 + i * 28}" y="70" width="28" height="400" fill="url(#gFold)"/>`;
      s += `<rect x="160" y="70" width="190" height="400" fill="url(#gCurtainShade)"/></g>`;
      s += `<g clip-path="url(#cpDrapeR)">`;
      for (let i = 0; i < 7; i++) s += `<rect x="${935 + i * 28}" y="70" width="28" height="400" fill="url(#gFold)"/>`;
      s += `<rect x="930" y="70" width="190" height="400" fill="url(#gCurtainShade)"/></g>`;
      // タッセル（留め房）
      s += `<polygon points="160,296 285,290 289,308 160,314" fill="url(#gGold)"/>`;
      s += `<polygon points="1120,296 995,290 991,308 1120,314" fill="url(#gGold)"/>`;
      s += `<circle cx="287" cy="299" r="10" fill="url(#gGold)"/><rect x="283" y="306" width="8" height="34" rx="3" fill="#c9a24a"/>`;
      s += `<circle cx="993" cy="299" r="10" fill="url(#gGold)"/><rect x="989" y="306" width="8" height="34" rx="3" fill="#c9a24a"/>`;
    }

    // 5) 上部のバランス（飾り幕）と額縁
    s += `<rect x="150" y="62" width="980" height="52" fill="url(#gValance)"/>`;
    for (let i = 0; i < 12; i++) {
      const x = 160 + i * 80;
      s += `<path d="M${x},112 Q${x + 40},156 ${x + 80},112 Z" fill="url(#gValance)" stroke="url(#gGold)" stroke-width="3"/>`;
    }
    s += `<rect x="150" y="108" width="980" height="6" fill="url(#gGold)"/>`;
    s += `<rect x="152" y="62" width="976" height="416" fill="none" stroke="url(#gGold)" stroke-width="14"/>`;

    // 6) 照明バトン
    s += `<rect x="110" y="26" width="1060" height="9" rx="3" fill="#20242c"/>`;
    const lampX = [240, 400, 560, 720, 880, 1040];
    lampX.forEach((x) => {
      if (l) {
        const tx = x + (640 - x) * 0.16;
        s += `<polygon points="${x - 12},62 ${x + 12},62 ${tx + 78},600 ${tx - 78},600" fill="url(#gBeam)" opacity=".55"/>`;
        s += `<circle cx="${x}" cy="60" r="26" fill="url(#gSpot)" filter="url(#fBlur)"/>`;
      }
      s += `<rect x="${x - 16}" y="35" width="32" height="22" rx="4" fill="#2a2f38"/>`;
      s += `<ellipse cx="${x}" cy="58" rx="14" ry="5" fill="${l ? "#fff6c0" : "#3a3f48"}"/>`;
    });

    // 7) 司会（緞帳の手前の演台に立つ）
    if (h) {
      s += `<ellipse cx="230" cy="706" rx="100" ry="13" fill="#000" opacity=".35"/>`;
      // 体（スーツ）
      s += `<path d="M186,568 C186,514 203,488 230,488 C257,488 274,514 274,568 Z" fill="#1d2230"/>`;
      s += `<polygon points="217,489 243,489 230,528" fill="#f6f6f6"/>`;
      s += `<polygon points="226,502 234,502 237,540 230,550 223,540" fill="#b3202f"/>`;
      // 首・頭・髪
      s += `<rect x="222" y="466" width="16" height="24" rx="4" fill="#e1b08c"/>`;
      s += `<circle cx="230" cy="444" r="27" fill="#ebbc98"/>`;
      s += `<path d="M202,442 C201,410 259,410 258,442 C251,426 209,426 202,442 Z" fill="#1c1511"/>`;
      s += `<circle cx="220" cy="448" r="2.5" fill="#2a1e18"/><circle cx="240" cy="448" r="2.5" fill="#2a1e18"/>`;
      s += `<path d="M222,458 Q230,464 238,458" fill="none" stroke="#8a4a3a" stroke-width="2.2" stroke-linecap="round"/>`;
      // 演台
      s += `<path d="M166,566 H294 L284,706 H176 Z" fill="url(#gWood)"/>`;
      s += `<rect x="158" y="556" width="144" height="18" rx="3" fill="#a7743f"/>`;
      s += `<rect x="158" y="556" width="144" height="4" rx="2" fill="#d2a066" opacity=".7"/>`;
      s += `<rect x="190" y="590" width="80" height="96" rx="4" fill="#000" opacity=".16"/>`;
      s += `<circle cx="230" cy="636" r="19" fill="none" stroke="url(#gGold)" stroke-width="4"/>`;
      s += `<path d="M230,624 L233.5,632 L242,633 L236,639 L237.5,648 L230,643.5 L222.5,648 L224,639 L218,633 L226.5,632 Z" fill="url(#gGold)"/>`;
      // マイク
      s += `<path d="M266,558 C270,522 262,500 252,488" fill="none" stroke="#1b1d22" stroke-width="3.2" stroke-linecap="round"/>`;
      s += `<ellipse cx="250" cy="482" rx="6.5" ry="10" transform="rotate(25 250 482)" fill="#2b2f37" stroke="#9aa4b2" stroke-width="1.2"/>`;
    }

    // 8) 暗転（アリーナなし）: 全体を暗く覆い、非常口灯と蓄光テープだけが光る
    if (!l) {
      s += `<rect width="1280" height="720" fill="#02040c" opacity=".8"/>`;
      s += `<rect width="1280" height="720" fill="#0a1a3a" opacity=".12"/>`;
      [64, 1216].forEach((cx) => {
        s += `<rect x="${cx - 44}" y="62" width="88" height="40" rx="6" fill="#19c26a" opacity=".55" filter="url(#fBlur)"/>`;
        s += `<rect x="${cx - 38}" y="68" width="76" height="28" rx="4" fill="#0f9d58" stroke="#b9ffd9" stroke-width="1.5"/>`;
        s += `<text x="${cx}" y="88" text-anchor="middle" font-size="16" font-weight="700" fill="#fff" font-family="'Hiragino Kaku Gothic ProN','Yu Gothic','Noto Sans JP',sans-serif">非常口</text>`;
      });
      for (let i = 0; i < 17; i++) s += `<rect x="${24 + i * 76}" y="486" width="30" height="5" rx="2" fill="#6bffa6" opacity=".55"/>`;
    }

    // 9) 状態ラベル（暗転でも読めるよう最前面）
    const font = "font-family=\"'Hiragino Kaku Gothic ProN','Yu Gothic','Noto Sans JP',sans-serif\"";
    const chip = (x, name, value, on) =>
      `<g><rect x="${x}" y="672" width="148" height="34" rx="17" fill="#0a0e16" fill-opacity=".86" stroke="#3a4352" stroke-width="1.5"/>` +
      `<circle cx="${x + 20}" cy="689" r="6.5" fill="${on ? "#3fb950" : "#6b7684"}"/>` +
      `<text x="${x + 36}" y="695" font-size="17" font-weight="700" fill="#e6edf3" ${font}>${name}：${value}</text></g>`;
    s += chip(792, "緞帳", c ? "閉" : "開", c);
    s += chip(950, "司会", h ? "有" : "無", h);
    s += chip(1108, "アリーナ", l ? "明転" : "暗転", l);
    s += `<text x="1256" y="660" text-anchor="end" font-size="15" font-weight="700" letter-spacing="2" fill="#c9d1d9" ${font}>PATTERN ${code}</text>`;

    const desc = `緞帳${c ? "閉" : "開"}・司会${h ? "あり" : "なし"}・アリーナ${l ? "明転" : "暗転"}`;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720" width="1280" height="720" role="img" aria-label="${desc}">` +
      `<title>${desc}（${code}）</title>${defs}${s}</svg>`
    );
  }

  function dataURI(st) {
    const state = typeof st === "string" ? stateOf(st) : st;
    return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(buildSVG(state));
  }

  // ---------------------------------------------------------
  // 差し替え画像（img/stage/111.png など）の探索
  // ---------------------------------------------------------
  const cache = {};

  /**
   * コードに対応する画像URLを返す Promise。
   * img/stage/<code>.png → .jpg の順に探し、無ければ組み込みSVGの Data URI。
   */
  function resolve(code) {
    if (cache[code]) return cache[code];
    cache[code] = new Promise((done) => {
      let i = 0;
      const next = () => {
        if (i >= IMAGE_EXTS.length) return done(dataURI(code));
        const url = `${IMAGE_DIR}${code}.${IMAGE_EXTS[i++]}`;
        const im = new Image();
        im.onload = () => done(url);
        im.onerror = next;
        im.src = url;
      };
      next();
    });
    return cache[code];
  }

  RB.StageImages = { CODES, IMAGE_DIR, IMAGE_EXTS, codeOf, stateOf, labelsOf, buildSVG, dataURI, resolve };
})(window);
