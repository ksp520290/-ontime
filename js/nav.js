/* ===========================================================
   nav.js — 全ページ共通のトップバーと「本番モード」ガードを描画する
   =========================================================== */

(function (global) {
  // このスクリプト自身のURL（同じフォルダの tutorial.js を読み込むために、実行中に控えておく）
  const NAV_SRC = (document.currentScript && document.currentScript.src) || "";

  // group: home | prod | other。ext:true は新しいタブで開く外部リンク
  const BROADCAST_URL = "https://ksp520290.github.io/broadcastGroup/";
  const PAGES = [
    { href: "index.html", label: "ホーム", group: "home", prod: false, always: true },
    { href: "rundown-view.html", label: "進行表", group: "prod", prod: true },
    { href: "operator.html", label: "オペレーター", group: "prod", prod: true },
    { href: "timer.html", label: "タイマー表示", group: "prod", prod: true },
    { href: "backstage.html", label: "バックステージ", group: "prod", prod: true },
    { href: "technician.html", label: "技術者用", group: "prod", prod: true },
    { href: BROADCAST_URL, label: "照明・音響用 ↗", group: "prod", prod: true, ext: true },
    { href: "schedule.html", label: "予定表", group: "other", prod: false },
    { href: "editor.html", label: "進行表エディタ", group: "other", prod: false },
    { href: "rehearsal.html", label: "机上リハ", group: "other", prod: false },
    { href: "retrospective.html", label: "振り返り", group: "other", prod: false },
  ];
  const GROUPS = [
    { key: "home", label: "ホーム", first: "index.html" },
    { key: "prod", label: "本番モード", first: "rundown-view.html" },
    { key: "other", label: "その他", first: "schedule.html" },
  ];

  function currentFile() {
    const path = location.pathname.split("/").pop();
    return path === "" ? "index.html" : path;
  }

  function renderTopbar(mountEl) {
    const cur = currentFile();
    const curPage = PAGES.find((p) => p.href === cur);
    const curGroup = curPage ? curPage.group : "home";
    const Store = global.RB.Store;

    const bar = document.createElement("div");
    bar.className = "topbar";
    bar.innerHTML = `
      <div class="brand"><span class="dot"></span>Runtime&nbsp;Board</div>
      <div class="project-name" id="rb-project-name">-</div>
      <nav class="topnav" id="rb-groups"></nav>
      <div class="sync-badge local" id="rb-sync-badge" role="status" aria-live="polite"></div>
      <button type="button" class="guide-btn" id="rb-guide-btn" title="このページの操作ガイドを最初から見る" aria-label="操作ガイドを表示">？&nbsp;<span class="gb-label">ガイド</span></button>
    `;
    const sub = document.createElement("div");
    sub.className = "subbar";
    sub.innerHTML = `<nav class="topnav" id="rb-topnav"></nav>`;
    mountEl.appendChild(bar);
    mountEl.appendChild(sub);
    const groupEl = bar.querySelector("#rb-groups");
    const navEl = sub.querySelector("#rb-topnav");

    function renderLinks(state) {
      const pm = state.meta && state.meta.productionMode;
      // 3つのグループタブ（本番モード中は「その他」を隠して編集系ロックを表示）
      groupEl.innerHTML = GROUPS.filter((g) => !(pm && g.key === "other"))
        .map((g) => `<a href="${g.first}" class="${g.key === curGroup ? "active" : ""}">${g.label}</a>`)
        .join("");
      if (pm) groupEl.innerHTML += `<span class="badge" title="本番モード中は編集系画面がロックされています" style="margin-left:6px;"><span class="dot"></span>🔒 編集系ロック中</span>`;

      // 選択中グループ内のモードをすべて表示（本番モードグループは全画面が並ぶ）
      const items = PAGES.filter((p) => p.group === curGroup);
      sub.style.display = curGroup === "home" ? "none" : "";
      navEl.innerHTML = items
        .map((p) => {
          const active = p.href === cur ? "active" : "";
          return p.ext
            ? `<a href="${p.href}" target="_blank" rel="noopener noreferrer" class="${active}">${p.label}</a>`
            : `<a href="${p.href}" class="${active}">${p.label}</a>`;
        })
        .join("");
    }

    Store.subscribe((state) => {
      const el = document.getElementById("rb-project-name");
      if (el) el.textContent = state.project.title || "無題のプロジェクト";
      renderLinks(state);
    });

    bindSyncBadge(bar.querySelector("#rb-sync-badge"));

    // ？ ガイド: そのページのチュートリアルをいつでも最初から再生（本番モード中でも手動なら表示可）
    bar.querySelector("#rb-guide-btn").addEventListener("click", openGuide);
    loadTutorial(); // 初回アクセス時の自動表示は tutorial.js 側が判定する
  }

  // ---------------- チュートリアル（js/tutorial.js）の読み込みと起動 ----------------

  let tutorialScript = null;

  /** tutorial.js を一度だけ読み込む。読み込み済み／完了後に cb を呼ぶ */
  function loadTutorial(cb) {
    if (global.RB.Tutorial) { if (cb) cb(); return; }
    if (!tutorialScript) {
      tutorialScript = document.createElement("script");
      tutorialScript.src = NAV_SRC ? NAV_SRC.replace(/nav\.js([?#].*)?$/, "tutorial.js") : "js/tutorial.js";
      tutorialScript.async = true;
      document.head.appendChild(tutorialScript);
    }
    if (cb) tutorialScript.addEventListener("load", cb, { once: true });
  }

  function openGuide() {
    loadTutorial(() => global.RB.Tutorial && global.RB.Tutorial.start());
  }

  // ---------------- 接続状態バッジ（全ページ共通） ----------------

  function clockText(ms) {
    if (!ms) return "--:--:--";
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  /** 接続状態 → { cls, icon, label, detail, title } */
  function describeSync(st) {
    const t = clockText(st.lastSyncAt);
    if (st.mode === "online") {
      return { cls: "online", icon: "🟢", label: "オンライン", detail: `(最終同期 ${t})`, title: `Firebaseで同期中（ルーム: ${st.room}）／最終同期 ${t}` };
    }
    if (st.mode === "offline") {
      return {
        cls: "offline",
        icon: "🟡",
        label: "オフライン・ローカル動作中",
        detail: `(最終 ${t})`,
        title: `通信が切れています。この端末では進行を続けられます。復旧すると自動で再同期します（最終同期 ${t}）`,
      };
    }
    return { cls: "local", icon: "⚪", label: "ローカルのみ", detail: "", title: "端末間同期は未設定です（同一ブラウザ内のタブ間のみ同期）" };
  }

  function bindSyncBadge(el, opts) {
    const Sync = global.RB.Sync;
    if (!el || !Sync) return;
    opts = opts || {};
    Sync.onStatusChange((st) => {
      const d = describeSync(st);
      el.className = "sync-badge " + d.cls + (opts.className ? " " + opts.className : "");
      el.title = d.title;
      el.innerHTML = `<span class="sb-icon">${d.icon}</span><span class="sb-label">${d.label}</span>${d.detail ? `<span class="sb-detail">${d.detail}</span>` : ""}`;
      if (opts.onlyWhen) el.style.display = opts.onlyWhen.includes(d.cls) ? "" : "none";
    });
  }

  /**
   * トップバーが無い全画面表示（timer / backstage）用の小さな固定バッジ。
   * 既定ではオフライン時のみ表示し、客席向け画面の邪魔をしない。
   */
  function mountFloatingBadge(opts) {
    opts = opts || {};
    const el = document.createElement("div");
    el.id = "rb-sync-badge-float";
    document.body.appendChild(el);
    bindSyncBadge(el, { className: "floating", onlyWhen: opts.onlyWhen || ["offline"] });
    if (opts.guide) mountFloatingGuide();
  }

  /**
   * トップバーが無い画面（backstage）用の小さな「？ ガイド」ボタン。
   * 客席向けの timer では呼ばない（mountFloatingBadge({ guide: true }) を指定した画面だけ）。
   */
  function mountFloatingGuide() {
    if (document.getElementById("rb-guide-float")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.id = "rb-guide-float";
    b.className = "guide-btn floating";
    b.title = "このページの操作ガイドを最初から見る";
    b.setAttribute("aria-label", "操作ガイドを表示");
    b.innerHTML = "？&nbsp;ガイド";
    b.addEventListener("click", openGuide);
    document.body.appendChild(b);
    loadTutorial();
  }

  /**
   * 本番モード中に、編集系ページ（prod:false かつ always ではない）が
   * 開かれた場合にロック画面を表示する。編集系ページの <main> 直下などに
   * 呼び出しておく。ロックされていれば true を返す。
   */
  function guardProductionMode(pageIsProd) {
    if (pageIsProd) return false;
    const Store = global.RB.Store;
    const state = Store.getState();
    if (!state.meta || !state.meta.productionMode) return false;

    const overlay = document.createElement("div");
    overlay.style.cssText =
      "position:fixed;inset:0;background:rgba(9,12,16,0.94);z-index:200;display:flex;align-items:center;justify-content:center;flex-direction:column;gap:14px;text-align:center;padding:20px;";
    overlay.innerHTML = `
      <div style="font-size:42px;">🔒</div>
      <div style="font-size:18px;font-weight:700;">本番モード中は編集できません</div>
      <div style="color:var(--text-1);font-size:13px;max-width:360px;">
        このページは編集系機能のため、本番モードがONの間は利用できません。
        ホーム画面で本番モードをOFFにしてから開いてください。
      </div>
      <a href="index.html" style="margin-top:6px;"><button class="primary">ホームへ戻る</button></a>
    `;
    document.body.appendChild(overlay);
    return true;
  }

  global.RB = global.RB || {};
  global.RB.Nav = { renderTopbar, guardProductionMode, mountFloatingBadge, mountFloatingGuide, openGuide, PAGES };
})(window);
