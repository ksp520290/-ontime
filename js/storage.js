/* ===========================================================
   storage.js
   進行表・プロジェクト・再生状態を localStorage に保持する
   データストア。ローカルの永続化に加えて sync.js が
   BroadcastChannel / Firebase 経由の同期を担当する。
   =========================================================== */

(function (global) {
  const KEY = "runtimeboard_v2";

  const DEFAULT_STATE = () => ({
    rev: 0, // 更新のたびに増える版数（同期の新旧比較に使用）
    project: {
      title: "無題のプロジェクト",
      venue: "",
      startTime: "09:00",
    },
    meta: {
      productionMode: false, // 本番モード（ON中は編集系画面をロック）
    },
    events: [],
    playback: {
      state: "stop", // 'stop' | 'play' | 'pause'
      loadedId: null,
      startedAt: null,
      elapsedBeforeStart: 0,
      addedTime: 0,
      showOffset: 0, // 完了済みイベントまでの累積の押し／巻き秒数（+押している / -巻いている）
      action: null, // 最後に行われた操作 'play'|'pause'|'stop'|'next'|'load'|'playEvent'|'addTime' …
      actionAt: null, // その操作のサーバー補正済み時刻(ms)。端末間・再接続時の新旧判定に使う
    },
    message: {
      text: "",
      visible: false,
      level: "normal",
    },
    lighting: {
      intermission: false, // 幕間
      arena: false, // アリーナ
      worklight: false, // 作業灯
    },
    sound: {
      mcMic: false, // 司会マイク ON/OFF
    },
    schedule: {
      notes: "", // （旧）連携内容。coop へ移行済み
      todos: [], // 予定表：todoリスト [{id, text, done}]
      calendar: {}, // 予定表：{ "YYYY-MM-DD": {title, body} }
      coop: [], // 連携事項 [{id, owner, text}]
    },
  });

  function uid(prefix) {
    return (
      (prefix || "e") + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4)
    );
  }

  function migrate(parsed) {
    const base = DEFAULT_STATE();
    if (!parsed || typeof parsed !== "object") return base;
    return {
      rev: parsed.rev || 0,
      project: Object.assign(base.project, parsed.project),
      meta: Object.assign(base.meta, parsed.meta),
      events: Array.isArray(parsed.events) ? parsed.events.map(migrateEvent) : [],
      playback: Object.assign(base.playback, parsed.playback),
      message: Object.assign(base.message, parsed.message),
      lighting: Object.assign(base.lighting, parsed.lighting),
      sound: Object.assign(base.sound, parsed.sound),
      schedule: migrateSchedule(parsed.schedule),
    };
  }

  function migrateSchedule(sc) {
    sc = sc || {};
    const coop = Array.isArray(sc.coop) ? sc.coop : [];
    if (!coop.length && sc.notes) coop.push({ id: uid("c"), owner: "未分類", text: sc.notes }); // 旧メモを移行
    return {
      notes: "",
      todos: Array.isArray(sc.todos) ? sc.todos : [],
      calendar: sc.calendar && typeof sc.calendar === "object" ? sc.calendar : {},
      coop,
    };
  }

  function migrateEvent(e) {
    return Object.assign(
      {
        id: uid(),
        type: "event", // 'event' | 'mc' | 'block'
        title: "",
        subtitle: "",
        presenter: "",
        note: "",
        duration: 0,
        colour: "",
        skip: false,
        curtain: "none", // 下手：緞帳 'none' | 'up' | 'down'（司会行のみ使用）
        memoKamite: "", // 上手：メモ（複数行）
        soundSource: "", // 音響：音源（複数行）
        mic: "", // 音響：マイク（複数行）
        memoLighting: "", // 照明：メモ（複数行）
        lightIntermission: false, // 照明：幕間
        lightArena: false, // 照明：アリーナ
        lightWork: false, // 照明：作業灯
        groupMc: false, // 音響：団体司会
        screen: false, // 緞帳（下手）：スクリーン使用
        reviewNote: "", // 振り返り
      },
      e
    );
  }

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return DEFAULT_STATE();
      return migrate(JSON.parse(raw));
    } catch (e) {
      console.warn("state load failed, resetting", e);
      return DEFAULT_STATE();
    }
  }

  let state = load();
  let lastRaw = JSON.stringify(state); // 自分が最後に保存／適用した localStorage の中身
  let lastSeenRaw = lastRaw; // 最後に評価した localStorage の中身（棄却したものも含む）。同じ文字列を再評価しない
  const listeners = new Set();

  /** サーバー補正済みの現在時刻。Sync 未ロード時は Date.now()。 */
  function syncNow() {
    const sy = global.RB && global.RB.Sync;
    return sy && sy.now ? sy.now() : Date.now();
  }

  function persist(bumpRev) {
    if (bumpRev !== false) state.rev = (state.rev || 0) + 1;
    lastRaw = JSON.stringify(state);
    lastSeenRaw = lastRaw;
    try {
      localStorage.setItem(KEY, lastRaw);
    } catch (e) {
      console.error("state save failed", e);
    }
    notify("local");
  }

  /** source: 'local'（この画面での操作） | 'external'（他タブ／他端末から適用） | 'init' */
  function notify(source) {
    listeners.forEach((fn) => {
      try {
        fn(state, { source: source || "local" });
      } catch (e) {
        console.error(e);
      }
    });
  }

  function ingestRaw(raw) {
    lastSeenRaw = raw;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      return;
    }
    applyExternal(parsed);
  }

  // 同一ブラウザの別タブ
  window.addEventListener("storage", (ev) => {
    if (ev.key !== KEY || ev.newValue == null) return;
    if (ev.newValue === lastRaw || ev.newValue === lastSeenRaw) return;
    ingestRaw(ev.newValue);
  });

  // storage イベント非対応環境向けのフォールバック。
  // 文字列比較だけで済ませ、自分の書き込み・評価済みの内容では何もしない。
  setInterval(() => {
    let raw = null;
    try {
      raw = localStorage.getItem(KEY);
    } catch (e) {
      return;
    }
    if (raw == null || raw === lastRaw || raw === lastSeenRaw) return;
    ingestRaw(raw);
  }, 700);

  /**
   * 外部（他タブ・同期層）の state を適用する。
   * ・既定では rev が古いものは無視（同一ブラウザ内の巻き戻り防止）
   * ・opts.force … Firebase 等サーバー順序を信頼する適用。rev は max を取って単調増加を保つ
   * ・正規化後の内容が現在と同一なら notify しない（無駄な再描画を防ぐ）
   */
  function applyExternal(parsed, opts) {
    const force = !!(opts && opts.force);
    const next = migrate(parsed);
    if (!force && (next.rev || 0) < (state.rev || 0)) return false;
    if (force) next.rev = Math.max(next.rev || 0, state.rev || 0);
    const nextRaw = JSON.stringify(next);
    if (nextRaw === lastRaw) return false;
    state = next;
    lastRaw = nextRaw;
    lastSeenRaw = nextRaw;
    try {
      if (localStorage.getItem(KEY) !== nextRaw) localStorage.setItem(KEY, nextRaw);
    } catch (e) {}
    notify("external");
    return true;
  }

  function stampPlayback(action) {
    state.playback.action = action;
    state.playback.actionAt = syncNow();
  }

  function mcTemplate() {
    return migrateEvent({
      id: uid("mc"),
      type: "mc",
      title: "司会",
      subtitle: "つなぎ",
      presenter: "司会者",
      note: "",
      duration: 60,
      colour: "#6b7684",
    });
  }

  const Store = {
    uid,
    KEY,

    getState() {
      return state;
    },

    getRev() {
      return state.rev || 0;
    },

    /** fn(state, { source }) 。source: 'init' | 'local' | 'external' */
    subscribe(fn) {
      listeners.add(fn);
      try {
        fn(state, { source: "init" });
      } catch (e) {
        console.error(e);
      }
      return () => listeners.delete(fn);
    },

    update(mutator) {
      const beforePb = JSON.stringify(state.playback);
      const beforeAt = state.playback.actionAt;
      mutator(state);
      // 再生状態が変わったのに操作時刻が更新されていなければ、ここで自動的に刻む
      if (JSON.stringify(state.playback) !== beforePb && state.playback.actionAt === beforeAt) {
        stampPlayback(state.playback.action || "update");
      }
      persist(true);
    },

    /**
     * 外部（同期層）から受け取った state を適用する。
     * 既定は rev の巻き戻りを無視。opts.force=true でサーバー順序を優先して適用。
     */
    applyRemote(newState, opts) {
      return applyExternal(newState, opts);
    },

    replaceAll(newState) {
      state = migrate(newState);
      stampPlayback("replaceAll");
      persist(true);
    },

    reset() {
      state = DEFAULT_STATE();
      stampPlayback("reset");
      persist(true);
    },

    exportJSON() {
      return JSON.stringify(state, null, 2);
    },

    /** イベントを1件追加し、直後に司会（つなぎ）を自動挿入する */
    addEventWithMc() {
      this.update((s) => {
        s.events.push(
          migrateEvent({
            id: uid(),
            type: "event",
            title: "新しいイベント",
            duration: 300,
            colour: "#58a6ff",
          })
        );
        s.events.push(mcTemplate());
      });
    },

    addBlock() {
      this.update((s) => {
        s.events.push(migrateEvent({ id: uid("b"), type: "block", title: "新しい見出し" }));
      });
    },

    loadDemo() {
      const ev = (title, presenter, note, duration, colour) =>
        migrateEvent({ id: uid(), type: "event", title, presenter: presenter || "", note: note || "", duration, colour: colour || "" });
      const mc = (subtitle) => {
        const m = mcTemplate();
        m.subtitle = subtitle || m.subtitle;
        return m;
      };
      const blk = (title) => migrateEvent({ id: uid("b"), type: "block", title });

      state = migrate({
        project: { title: "秋季発表会 2026", venue: "第一ホール", startTime: "13:00" },
        events: [
          blk("開場・受付"),
          ev("オープニング映像", "", "", 180, "#58a6ff"),
          mc("開会挨拶へつなぐ"),
          ev("開会挨拶", "実行委員長", "", 300, "#58a6ff"),
          blk("第一部"),
          ev("吹奏楽部 演奏", "吹奏楽部", "3曲を予定", 900, "#3fb950"),
          mc("演劇部へつなぐ"),
          ev("演劇部 発表", "演劇部", "", 1200, "#3fb950"),
          mc("休憩案内"),
          ev("休憩", "", "客席照明ON", 600, "#f0a020"),
          blk("第二部"),
          ev("ダンス部 発表", "ダンス部", "", 720, "#a371f7"),
          mc("有志発表へつなぐ"),
          ev("有志発表", "有志団体", "入れ替え含む", 900, "#a371f7"),
          mc("閉会挨拶へつなぐ"),
          ev("閉会挨拶", "副委員長", "", 240, "#58a6ff"),
          ev("記念撮影", "", "全員ステージへ", 300, "#e5484d"),
        ],
      });
      stampPlayback("loadDemo");
      persist(true);
    },
  };

  global.RB = global.RB || {};
  global.RB.Store = Store;
})(window);
