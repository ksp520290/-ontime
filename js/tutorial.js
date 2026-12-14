/* ===========================================================
   tutorial.js — 全ページ共通チュートリアル（スポットライト形式）
   -----------------------------------------------------------
   ・外部ライブラリなし。js/nav.js から動的に読み込まれる。
   ・画面全体を半透明の黒で覆い、対象要素だけを明るく見せる
     「スポットライト」＋「吹き出しカード」で案内する。
   ・自動表示の条件（すべて満たしたときだけ自動で出る）
       1. そのページ専用ガイドがある
       2. ページ別の完了フラグ（ontime_tutorial_done_<page>）が無い
       3. 「今日は表示しない」で保存した日付が今日ではない
       4. 本番モードがOFF、かつ再生中／一時停止中ではない
     手動（？ ガイド ボタン）は 2〜4 を無視していつでも表示できる。

   localStorage キー
     ontime_tutorial_done_<page>  : "1"（最後まで見た）  例: ..._index / ..._rehearsal
     ontime_tutorial_hide_date    : "YYYY-MM-DD"（今日は表示しない）
   =========================================================== */

(function (global) {
  "use strict";

  const RB = (global.RB = global.RB || {});

  // ---------------------------------------------------------
  // 設定
  // ---------------------------------------------------------
  const LS_DONE_PREFIX = "ontime_tutorial_done_";
  const LS_HIDE_DATE = "ontime_tutorial_hide_date";
  const STORE_KEY = "runtimeboard_v2"; // storage.js と同じキー（本番モード判定のフォールバック用）
  const AUTO_DELAY_MS = 700; // ページ描画後、自動表示するまでの待ち時間
  const SPOT_PAD = 8; // スポットライトの余白(px)
  const CARD_GAP = 16; // 対象と吹き出しの間隔(px)

  /**
   * 「×」「スキップ」で途中終了したとき、そのページを“完了”扱いにするか。
   *  false: 最後まで見たときだけ完了。途中で閉じた場合は次回アクセス時にまた出る
   *         （出したくない日は「今日は表示しない」にチェック）
   *  true : 途中で閉じても完了扱い（次回から自動表示しない）
   */
  const MARK_DONE_ON_SKIP = false;

  // ---------------------------------------------------------
  // ガイド定義
  //   target: セレクタの配列（先に見つかった“表示中”の要素を使う）。
  //           null / 見つからない場合は画面中央のモーダル表示になる。
  // ---------------------------------------------------------

  // A. ポータル・全体ガイド（index.html）
  const GUIDE_PORTAL = {
    name: "全体ガイド",
    steps: [
      {
        title: "-ontime へようこそ！",
        body: "イベントの台本作成からリハーサル、本番のタイムキープまでを一元管理する舞台進行システムです。まずは基本的な使い方を1分でご案内します。",
        target: null,
      },
      {
        title: "① まずは進行表（香盤表）を作成",
        body: "「進行表エディタ」で演目や転換のタイムスケジュールを作成します。作成したデータは全スタッフの画面にリアルタイムで共有されます。",
        target: ['a.view-card[href="editor.html"]'],
      },
      {
        title: "② 机上リハーサルで事前シミュレーション",
        body: "現場に入る前に、進行の流れや舞台上の配置・照明・緞帳の動きを画面上でシミュレーションし、認識のズレを防ぎます。",
        target: ['a.view-card[href="rehearsal.html"]'],
      },
      {
        title: "③ 本番は役割別の専用画面を使用",
        body: "本番当日は、進行管理の「オペレーター」、音響・照明向けの「テクニシャン」、演者向けの「バックステージ」「タイマー」など、役割に応じた画面を開きます。",
        target: [".prod-block", 'a.view-card[href="operator.html"]'],
      },
      {
        title: "準備完了です！",
        body: "各画面を開くと、その画面専用の操作ガイドが自動で表示されます。迷ったときはいつでも右上の「？ ガイド」から見直せます。",
        target: ["#rb-guide-btn", "#rb-guide-float"],
      },
    ],
  };

  // B. 各画面のピンポイントガイド
  const GUIDE_EDITOR = {
    name: "進行表エディタ",
    steps: [
      {
        title: "進行データの編集",
        body: "ここで演目名・所要時間・担当者・メモを入力します。行の追加や並び替えもドラッグ＆ドロップで直感的に行えます。",
        target: ["main .panel.scroll-x", "#rundown-table"],
      },
      {
        title: "データの保存と同期",
        body: "編集した内容はブラウザに自動保存されるほか、同期機能を使って他のスタッフの端末へ即座に反映できます。",
        target: ["#rb-sync-badge"],
      },
      {
        title: "共有用ビュー・出力",
        body: "閲覧専用画面（rundown-view.html）を使えば、誤操作の心配なく出演者やスタッフに進行表を共有できます。",
        target: ["#btn-print", ".toolbar"],
      },
    ],
  };

  const GUIDE_REHEARSAL = {
    name: "机上リハ",
    steps: [
      {
        title: "進行のシミュレーション",
        body: "進行表に沿ってシーンを切り替えながら、時間配分や転換のタイミングに無理がないか確認します。",
        target: ["#rh-list-panel", "#rh-list"],
      },
      {
        title: "舞台状態の切り替え（緞帳・司会・全照）",
        body: "左側のスイッチで『緞帳の開閉』『司会の有無』『全照の明暗』を切り替え、各シーンのステージイメージを視覚的に確認できます。",
        target: ["#stage-ctrl"],
      },
      {
        title: "360度ステージビュー",
        body: "360度ビューアーに切り替えると、ピアノ・白台・スクリーン・マイクなどの配置を多角的にチェックできます。（※現在準備中の機能です）",
        target: ["#view-360"],
      },
    ],
  };

  const GUIDE_OPERATOR = {
    name: "オペレーター画面",
    steps: [
      {
        title: "メインタイマーの操作",
        body: "本番の進行はここから操作します。『スタート』『一時停止』『次の項目へ』ボタンで全体の時間をコントロールします。",
        target: [".now-panel"],
      },
      {
        title: "押し・巻きのリアルタイム把握",
        body: "予定時刻と現在の進行のズレ（押し・巻き）が自動計算され、全スタッフの画面にリアルタイム送信されます。",
        target: ["#offset-badge"],
      },
      {
        title: "緊急時の時間調整",
        body: "演目の延長やカットが発生しても、ここから時間を調整すれば後続の予定時刻がすべて自動で再計算されます。",
        target: [".addtime-row"],
      },
    ],
  };

  // テクニシャン／バックステージ共通（ページごとに存在する要素が先に採用される）
  const GUIDE_TECH = {
    name: "テクニシャン／バックステージ",
    steps: [
      {
        title: "現在の進行と残り時間",
        body: "今ステージ上で進んでいる演目と、終了までのカウントダウンが大きく表示されます。",
        target: ["#pinbar", ".backstage-main"],
      },
      {
        title: "キュー（きっかけ）と準備事項の確認",
        body: "自分の担当（音響・照明・舞台転換・演者スタンバイ）に関わる注意事項や次のキューがハイライト表示されます。",
        target: ["main .panel.scroll-x", ".backstage-queue"],
      },
    ],
  };

  const GUIDE_SCHEDULE = {
    name: "スケジュール画面",
    steps: [
      {
        title: "全体スケジュールの管理",
        body: "リハーサル日程や集合時間などのスケジュールを一覧で管理できます。",
        target: ["#page-content .grid-2 > div:first-child .panel", "#cal-grid"],
      },
      {
        title: "Googleカレンダー＆Classroom連携",
        body: "決定した予定はボタンひとつでGoogleカレンダーへ登録したり、Google Classroomへ連絡事項として自動投稿して共有漏れを防げます。（※現在準備中の機能です）",
        target: ["#ext-integrations"],
      },
    ],
  };

  const GUIDES = {
    portal: GUIDE_PORTAL,
    editor: GUIDE_EDITOR,
    rehearsal: GUIDE_REHEARSAL,
    operator: GUIDE_OPERATOR,
    tech: GUIDE_TECH,
    schedule: GUIDE_SCHEDULE,
  };

  // ページ名（拡張子なしのファイル名）→ ガイド
  // ここに無いページ（rundown-view / retrospective / timer）は自動表示なし。
  // 手動で「？ ガイド」を押したときは全体ガイドを再生する。
  const PAGE_GUIDE = {
    index: "portal",
    editor: "editor",
    rehearsal: "rehearsal",
    operator: "operator",
    technician: "tech",
    backstage: "tech",
    schedule: "schedule",
  };

  // ---------------------------------------------------------
  // 小物
  // ---------------------------------------------------------
  function pageKey() {
    const f = (location.pathname.split("/").pop() || "index.html").replace(/\.html?$/i, "");
    return f || "index";
  }

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // 本文中の「（※…）」は注記として少し控えめに表示する
  function bodyHtml(text) {
    return esc(text).replace(/（※([^）]*)）/g, '<span class="tut-note">（※$1）</span>');
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }
  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function lsGet(k) {
    try { return localStorage.getItem(k); } catch (e) { return null; }
  }
  function lsSet(k, v) {
    try { localStorage.setItem(k, v); } catch (e) { /* プライベートモード等では黙って無視 */ }
  }
  function lsRemove(k) {
    try { localStorage.removeItem(k); } catch (e) { /* noop */ }
  }

  // ---------------------------------------------------------
  // 状態判定
  // ---------------------------------------------------------
  function readState() {
    try {
      if (RB.Store && typeof RB.Store.getState === "function") return RB.Store.getState();
    } catch (e) { /* フォールバックへ */ }
    try {
      const raw = lsGet(STORE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  function stateIsProduction(s) {
    return !!(s && s.meta && s.meta.productionMode);
  }

  /** 本番モードがONか */
  function isProductionMode() {
    return stateIsProduction(readState());
  }

  /** 本番稼働中か（本番モードON、またはタイマーが再生中／一時停止中） */
  function stateIsLive(s) {
    if (!s) return false;
    if (stateIsProduction(s)) return true;
    const pb = s.playback;
    return !!(pb && (pb.state === "play" || pb.state === "pause"));
  }
  function isLive() {
    return stateIsLive(readState());
  }

  function isDone(key) {
    return lsGet(LS_DONE_PREFIX + key) === "1";
  }
  function isHiddenToday() {
    return lsGet(LS_HIDE_DATE) === todayStr();
  }

  // ---------------------------------------------------------
  // 対象要素の探索
  // ---------------------------------------------------------
  function isVisible(el) {
    if (!el || !el.getClientRects().length) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none";
  }

  function resolveTarget(step) {
    if (!step || !step.target) return null;
    for (const sel of step.target) {
      let el = null;
      try { el = document.querySelector(sel); } catch (e) { el = null; }
      if (isVisible(el)) return el;
    }
    return null;
  }

  // ---------------------------------------------------------
  // 実行時の状態とDOM
  // ---------------------------------------------------------
  let active = null; // 表示中のチュートリアル
  let storeBound = false;
  let rafId = 0;

  function buildDom() {
    const root = document.createElement("div");
    root.id = "rb-tut";
    root.innerHTML = `
      <div class="tut-shield"></div>
      <div class="tut-spot center" aria-hidden="true"></div>
      <div class="tut-card" role="dialog" aria-modal="true" aria-labelledby="tut-title" aria-describedby="tut-body" tabindex="-1">
        <span class="tut-arrow" aria-hidden="true"></span>
        <div class="tut-head">
          <span class="tut-step" id="tut-step" aria-live="polite"></span>
          <button type="button" class="tut-x" id="tut-skip" aria-label="スキップして閉じる" title="スキップ">×</button>
        </div>
        <h3 class="tut-title" id="tut-title"></h3>
        <p class="tut-body" id="tut-body"></p>
        <div class="tut-progress" aria-hidden="true"><i id="tut-bar"></i></div>
        <label class="tut-today"><input type="checkbox" id="tut-today" /> 今日は表示しない</label>
        <div class="tut-actions">
          <button type="button" class="tut-btn ghost" id="tut-prev">戻る</button>
          <button type="button" class="tut-btn primary" id="tut-next">次へ</button>
        </div>
      </div>`;
    document.body.appendChild(root);
    return {
      root,
      spot: root.querySelector(".tut-spot"),
      card: root.querySelector(".tut-card"),
      arrow: root.querySelector(".tut-arrow"),
      stepEl: root.querySelector("#tut-step"),
      titleEl: root.querySelector("#tut-title"),
      bodyEl: root.querySelector("#tut-body"),
      bar: root.querySelector("#tut-bar"),
      today: root.querySelector("#tut-today"),
      prev: root.querySelector("#tut-prev"),
      next: root.querySelector("#tut-next"),
      skip: root.querySelector("#tut-skip"),
    };
  }

  // ---------------------------------------------------------
  // 表示
  // ---------------------------------------------------------
  function show(idx) {
    const a = active;
    if (!a) return;
    a.idx = Math.max(0, Math.min(a.steps.length - 1, idx));
    const step = a.steps[a.idx];
    const last = a.idx === a.steps.length - 1;

    a.dom.stepEl.textContent = `${a.idx + 1} / ${a.steps.length}`;
    a.dom.titleEl.textContent = step.title;
    a.dom.bodyEl.innerHTML = bodyHtml(step.body);
    a.dom.bar.style.width = `${((a.idx + 1) / a.steps.length) * 100}%`;
    a.dom.prev.disabled = a.idx === 0;
    a.dom.next.textContent = last ? "完了" : "次へ";

    // 対象を画面内へ（大きすぎる要素は上端を合わせる）
    const el = resolveTarget(step);
    if (el) {
      const r = el.getBoundingClientRect();
      const fits = r.top >= 56 && r.bottom <= innerHeight - 8;
      if (!fits) {
        el.scrollIntoView({ block: r.height > innerHeight * 0.6 ? "start" : "center", inline: "nearest" });
      }
    }
    layout();
    // スクロールや遅延描画で位置がずれた場合の再補正
    setTimeout(layout, 120);
    setTimeout(layout, 450);

    try { a.dom.next.focus({ preventScroll: true }); } catch (e) { /* noop */ }
  }

  function clamp(v, lo, hi) {
    return Math.max(lo, Math.min(hi, v));
  }

  function layout() {
    const a = active;
    if (!a) return;
    const step = a.steps[a.idx];
    const el = resolveTarget(step);
    const { spot, card, arrow } = a.dom;
    const vw = innerWidth;
    const vh = innerHeight;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    arrow.className = "tut-arrow";

    // 対象なし → 画面中央のモーダル
    if (!el) {
      spot.classList.add("center");
      spot.style.cssText = `top:${vh / 2}px;left:${vw / 2}px;width:0;height:0;`;
      card.classList.add("modal");
      card.style.top = `${Math.max(12, (vh - ch) / 2)}px`;
      card.style.left = `${Math.max(12, (vw - cw) / 2)}px`;
      return;
    }

    card.classList.remove("modal");
    spot.classList.remove("center");

    // スポットライト（画面外にはみ出す巨大要素は画面内にクリップ）
    const r = el.getBoundingClientRect();
    const top = Math.max(4, r.top - SPOT_PAD);
    const left = Math.max(4, r.left - SPOT_PAD);
    const right = Math.min(vw - 4, r.right + SPOT_PAD);
    const bottom = Math.min(vh - 4, r.bottom + SPOT_PAD);
    const sw = Math.max(0, right - left);
    const sh = Math.max(0, bottom - top);
    spot.style.cssText = `top:${top}px;left:${left}px;width:${sw}px;height:${sh}px;`;

    // 吹き出しの位置：下 → 上 → 右 → 左 → 画面下部に重ねる
    const cx = left + sw / 2;
    const cy = top + sh / 2;
    let ctop;
    let cleft;
    let side = "";
    if (vh - bottom - CARD_GAP >= ch) {
      ctop = bottom + CARD_GAP;
      cleft = clamp(cx - cw / 2, 12, vw - cw - 12);
      side = "top"; // 矢印はカードの上辺
    } else if (top - CARD_GAP >= ch) {
      ctop = top - CARD_GAP - ch;
      cleft = clamp(cx - cw / 2, 12, vw - cw - 12);
      side = "bottom";
    } else if (vw - right - CARD_GAP >= cw) {
      cleft = right + CARD_GAP;
      ctop = clamp(cy - ch / 2, 12, vh - ch - 12);
      side = "left";
    } else if (left - CARD_GAP >= cw) {
      cleft = left - CARD_GAP - cw;
      ctop = clamp(cy - ch / 2, 12, vh - ch - 12);
      side = "right";
    } else {
      cleft = clamp(cx - cw / 2, 12, vw - cw - 12);
      ctop = Math.max(12, vh - ch - 16);
    }
    card.style.top = `${ctop}px`;
    card.style.left = `${cleft}px`;

    if (side === "top" || side === "bottom") {
      arrow.classList.add("at-" + side);
      arrow.style.left = `${clamp(cx - cleft - 7, 16, cw - 30)}px`;
      arrow.style.top = "";
    } else if (side) {
      arrow.classList.add("at-" + side);
      arrow.style.top = `${clamp(cy - ctop - 7, 16, ch - 30)}px`;
      arrow.style.left = "";
    }
  }

  function scheduleLayout() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      layout();
    });
  }

  // ---------------------------------------------------------
  // 開始・終了
  // ---------------------------------------------------------
  /**
   * チュートリアルを開始する。
   * @param {Object} [opts]
   * @param {string}  [opts.page]  ページ名（省略時は現在のページ）
   * @param {boolean} [opts.auto]  自動表示か（本番稼働の検知で自動表示のみ閉じる）
   */
  function start(opts) {
    opts = opts || {};
    if (active) close("replace");
    const key = opts.page || pageKey();
    const guideKey = PAGE_GUIDE[key];
    const guide = GUIDES[guideKey] || GUIDES.portal;

    const dom = buildDom();
    active = {
      key,
      hasOwnGuide: !!guideKey,
      guide,
      steps: guide.steps,
      idx: 0,
      auto: !!opts.auto,
      dom,
      opener: document.activeElement,
    };
    document.documentElement.classList.add("tut-open");

    dom.next.addEventListener("click", () => {
      if (active.idx >= active.steps.length - 1) close("finish");
      else show(active.idx + 1);
    });
    dom.prev.addEventListener("click", () => show(active.idx - 1));
    dom.skip.addEventListener("click", () => close("skip"));

    global.addEventListener("resize", scheduleLayout);
    global.addEventListener("scroll", scheduleLayout, true);
    document.addEventListener("keydown", onKey, true);
    bindStore();

    show(0);
  }

  function close(reason) {
    const a = active;
    if (!a) return;
    active = null;

    global.removeEventListener("resize", scheduleLayout);
    global.removeEventListener("scroll", scheduleLayout, true);
    document.removeEventListener("keydown", onKey, true);

    const today = a.dom.today.checked;
    const finished = reason === "finish";
    const skipped = reason === "skip";

    // 「今日は表示しない」: 閉じる／スキップ／完了のいずれでも日付を保存
    if (today && (finished || skipped)) lsSet(LS_HIDE_DATE, todayStr());
    // 完了フラグ（そのページ専用ガイドがあるページのみ）
    if (a.hasOwnGuide && (finished || (skipped && MARK_DONE_ON_SKIP))) {
      lsSet(LS_DONE_PREFIX + a.key, "1");
    }

    a.dom.root.remove();
    document.documentElement.classList.remove("tut-open");
    if (a.opener && typeof a.opener.focus === "function" && document.contains(a.opener)) {
      try { a.opener.focus({ preventScroll: true }); } catch (e) { /* noop */ }
    }
  }

  function onKey(ev) {
    if (!active) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      close("skip");
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      if (active.idx < active.steps.length - 1) show(active.idx + 1);
    } else if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      if (active.idx > 0) show(active.idx - 1);
    } else if (ev.key === "Tab") {
      // フォーカスを吹き出しカード内に閉じ込める
      const f = Array.from(active.dom.card.querySelectorAll("button:not([disabled]), input"));
      if (!f.length) return;
      const first = f[0];
      const last = f[f.length - 1];
      if (!active.dom.card.contains(document.activeElement)) {
        ev.preventDefault();
        first.focus();
      } else if (ev.shiftKey && document.activeElement === first) {
        ev.preventDefault();
        last.focus();
      } else if (!ev.shiftKey && document.activeElement === last) {
        ev.preventDefault();
        first.focus();
      }
    }
  }

  /** 自動表示中に本番稼働へ切り替わった場合（他端末の操作など）は、その場で閉じる */
  function bindStore() {
    if (storeBound || !RB.Store || typeof RB.Store.subscribe !== "function") return;
    storeBound = true;
    RB.Store.subscribe((s) => {
      if (active && active.auto && stateIsLive(s)) close("live");
    });
  }

  // ---------------------------------------------------------
  // 自動表示
  // ---------------------------------------------------------
  /** 条件を満たしたときだけ自動表示する。表示したら true */
  function autoStart() {
    const key = pageKey();
    if (!PAGE_GUIDE[key]) return false;
    if (active || document.getElementById("rb-tut")) return false;
    if (isLive()) return false; // 【本番モード・本番稼働中は絶対に自動表示しない】
    if (isHiddenToday()) return false; // 「今日は表示しない」
    if (isDone(key)) return false; // 完了済み
    start({ page: key, auto: true });
    return true;
  }

  function scheduleAutoStart() {
    const run = () => setTimeout(autoStart, AUTO_DELAY_MS);
    if (document.readyState === "complete") run();
    else global.addEventListener("load", run, { once: true });
  }

  /** デバッグ・サポート用: 完了フラグと「今日は表示しない」をすべて消す */
  function resetAll() {
    Object.keys(PAGE_GUIDE).forEach((k) => lsRemove(LS_DONE_PREFIX + k));
    lsRemove(LS_HIDE_DATE);
  }

  RB.Tutorial = {
    /** 手動表示（？ ガイド ボタン）。現在のページのガイドを最初から再生する */
    start: (opts) => start(Object.assign({ auto: false }, opts || {})),
    autoStart,
    isProductionMode,
    isLive,
    isDone,
    isHiddenToday,
    resetAll,
    GUIDES,
    PAGE_GUIDE,
  };

  scheduleAutoStart();
})(window);
