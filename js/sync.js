/* ===========================================================
   sync.js
   リアルタイム同期レイヤー。

   ■ 同期の経路
   ・同一ブラウザ内の複数タブ … BroadcastChannel（遅延ほぼ0）
   ・端末間 … Firebase Realtime Database（要 Config / ルームID）

   ■ Firebase 上のデータ構造（rooms/<room>/）
   ・data     … 進行表・メッセージ・照明/音響・予定表など「タイマー以外」の全データ
   ・playback … 再生状態。操作の瞬間に1回だけ書く
                { state, loadedId, startedAt, elapsedBeforeStart, addedTime,
                  showOffset, action, actionAt }
                startedAt / actionAt は Sync.now()（サーバー補正済み時刻）で記録。
                経過・残り時間は各端末が自分の描画ループで算出し、
                経過数値そのものは送信しない。
   ・state（旧形式）… 読み取りのみ。data / playback が無いルームの初期移行に使用。

   ■ 時刻
   Sync.now() = Date.now() + serverOffsetMs
   serverOffsetMs は Firebase の .info/serverTimeOffset から取得し、
   localStorage にキャッシュする（オフラインでも同じ補正で動き続ける）。
   同期未設定の端末は Date.now() のまま。

   ■ オフライン
   切断中もローカルで操作でき、変更は dirty として保持。
   再接続時に「操作時刻の新しい側」を採用する（ローカルが新しければ送信、
   サーバーが新しければ受信）。
   =========================================================== */

(function (global) {
  const Store = global.RB.Store;
  const CHANNEL_NAME = "runtimeboard_sync_v2";
  const ROOM_KEY = "runtimeboard_room";
  const FB_CONFIG_KEY = "runtimeboard_firebase_config";
  const OFFSET_KEY = "runtimeboard_server_offset";
  const LASTSYNC_KEY = "runtimeboard_last_sync";
  const META_KEY = "runtimeboard_sync_meta";
  const SHARE_PARAM = "sync";
  const SHARE_CONFIG_KEYS = ["apiKey", "authDomain", "databaseURL", "projectId", "appId"];

  const clientId = Math.random().toString(36).slice(2, 10);
  let applyingRemote = false;
  let bc = null;
  let fbDb = null;
  let fbRef = null;
  let fbStatus = "off"; // 'off' | 'connecting' | 'connected' | 'error'
  let fbConnected = false; // .info/connected
  let browserOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
  let retryTimer = null;
  let connecting = false;
  // 再接続直後は、サーバー側の値が届くまで（最大 RECONNECT_HOLD_MS）未送信分の送信を保留し、
  // 新旧を比べてから送る。これを待たずに送ると、サーバー側が新しくてもローカルの古い操作で上書きしてしまう。
  const RECONNECT_HOLD_MS = 1000;
  const awaiting = { data: false, playback: false };
  let holdTimer = null;
  const statusListeners = new Set();

  // ---------------- localStorage ヘルパー ----------------

  function lsGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (e) {
      return null;
    }
  }
  function lsSet(key, val) {
    try {
      localStorage.setItem(key, val);
    } catch (e) {}
  }
  function lsRemove(key) {
    try {
      localStorage.removeItem(key);
    } catch (e) {}
  }

  function getRoomId() {
    return lsGet(ROOM_KEY) || "";
  }
  function setRoomId(id) {
    lsSet(ROOM_KEY, id || "");
  }
  function getFirebaseConfig() {
    try {
      const raw = lsGet(FB_CONFIG_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }
  function setFirebaseConfig(cfgObj) {
    if (!cfgObj) lsRemove(FB_CONFIG_KEY);
    else lsSet(FB_CONFIG_KEY, JSON.stringify(cfgObj));
  }
  function isEnabled() {
    return !!(getFirebaseConfig() && getRoomId());
  }

  // ---------------- 時刻（サーバー補正） ----------------

  let serverOffsetMs = Number(lsGet(OFFSET_KEY)) || 0;

  /** サーバー補正済みの現在時刻(ms)。同期未設定なら Date.now()。 */
  function now() {
    return Date.now() + (isEnabled() ? serverOffsetMs : 0);
  }

  function setServerOffset(ms) {
    if (typeof ms !== "number" || !isFinite(ms)) return;
    serverOffsetMs = ms;
    lsSet(OFFSET_KEY, String(ms));
  }

  // ---------------- 接続状態 / 最終同期 ----------------

  let lastSyncAt = Number(lsGet(LASTSYNC_KEY)) || 0;
  let lastSyncSaved = 0;

  function touchLastSync() {
    lastSyncAt = now();
    if (Date.now() - lastSyncSaved > 15000) {
      lastSyncSaved = Date.now();
      lsSet(LASTSYNC_KEY, String(lastSyncAt));
    }
    notifyStatus();
  }

  function getStatus() {
    const enabled = isEnabled();
    const mode = !enabled ? "local" : fbConnected && browserOnline ? "online" : "offline";
    return {
      firebase: fbStatus,
      broadcastChannel: !!bc,
      room: getRoomId(),
      clientId,
      online: browserOnline,
      connected: fbConnected,
      lastSyncAt,
      mode, // 'online' | 'offline' | 'local'
    };
  }

  function notifyStatus() {
    const st = getStatus();
    statusListeners.forEach((fn) => {
      try {
        fn(st);
      } catch (e) {}
    });
  }

  function setStatus(s) {
    fbStatus = s;
    notifyStatus();
  }

  // 接続中は「最終同期」を現在時刻に進める（ネットワーク通信は発生しない）
  setInterval(() => {
    if (isEnabled() && fbConnected && browserOnline) touchLastSync();
  }, 5000);

  window.addEventListener("online", () => {
    browserOnline = true;
    notifyStatus();
    if (isEnabled() && !fbRef) connectFirebase();
  });
  window.addEventListener("offline", () => {
    browserOnline = false;
    notifyStatus();
  });

  // ---------------- 未送信（dirty）管理 ----------------

  const meta = (function () {
    try {
      return Object.assign({ room: "", dataAt: 0, dataDirty: false, pbDirty: false }, JSON.parse(lsGet(META_KEY) || "{}"));
    } catch (e) {
      return { room: "", dataAt: 0, dataDirty: false, pbDirty: false };
    }
  })();
  function saveMeta() {
    lsSet(META_KEY, JSON.stringify(meta));
  }

  function splitState(state) {
    const data = Object.assign({}, state);
    delete data.playback;
    delete data.rev;
    return { data, playback: state.playback };
  }

  let lastDataJson = JSON.stringify(splitState(Store.getState()).data);
  let lastPbJson = JSON.stringify(Store.getState().playback);

  function isBlank(state) {
    return !state.events || !state.events.length;
  }

  // ---------------- BroadcastChannel（同一ブラウザ内、遅延ほぼ0） ----------------

  function initBroadcastChannel() {
    if (typeof BroadcastChannel === "undefined") return;
    try {
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = (ev) => {
        const msg = ev.data;
        if (!msg || msg.origin === clientId) return;
        applyingRemote = true;
        Store.applyRemote(msg.state);
        applyingRemote = false;
        // 他タブ経由で取り込んだ分は Firebase へ再送しない（送信元タブが送る）
        lastDataJson = JSON.stringify(splitState(Store.getState()).data);
        lastPbJson = JSON.stringify(Store.getState().playback);
      };
    } catch (e) {
      bc = null;
    }
  }

  function broadcastLocal(state) {
    if (!bc) return;
    try {
      bc.postMessage({ origin: clientId, state });
    } catch (e) {}
  }

  // ---------------- Firebase Realtime Database ----------------

  function loadFirebaseSdk(cb) {
    if (global.firebase && global.firebase.database) return cb();
    let pending = 2;
    let failed = false;
    function done() {
      pending -= 1;
      if (pending === 0 && !failed) cb();
    }
    function fail() {
      if (failed) return;
      failed = true;
      connecting = false;
      setStatus("error");
      scheduleRetry();
    }
    [
      "https://www.gstatic.com/firebasejs/9.23.0/firebase-app-compat.js",
      "https://www.gstatic.com/firebasejs/9.23.0/firebase-database-compat.js",
    ].forEach((src) => {
      const s = document.createElement("script");
      s.src = src;
      s.onload = done;
      s.onerror = fail;
      document.head.appendChild(s);
    });
  }

  /** SDK の読み込み失敗（オフライン起動など）時の自動再試行 */
  function scheduleRetry() {
    clearTimeout(retryTimer);
    if (!isEnabled()) return;
    retryTimer = setTimeout(() => {
      if (isEnabled() && !fbRef && browserOnline) connectFirebase();
      else if (isEnabled() && !fbRef) scheduleRetry();
    }, 15000);
  }

  function serverTs() {
    return global.firebase.database.ServerValue.TIMESTAMP;
  }

  function fbReady() {
    return !!(fbRef && fbConnected);
  }

  function showError(e) {
    const m = String((e && (e.code || e.message)) || e);
    const why = /permission/i.test(m) ? "読み書きが拒否されました。ルールで rooms/$room を許可してください。"
      : /databaseURL|database url|parse/i.test(m) ? "Firebase Config の databaseURL を確認してください。"
      : "Config・ルームID・通信状態を確認してください。";
    let el = document.getElementById("sync-error");
    if (!el) {
      el = document.createElement("div");
      el.id = "sync-error";
      el.setAttribute("role", "alert");
      el.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;z-index:999;padding:10px;background:#8b1e1e;color:#fff;border-radius:6px;font-size:13px";
      el.onclick = () => el.remove();
      document.body.appendChild(el);
    }
    el.textContent = "同期エラー: " + why + " ローカル操作は続けられます（タップで閉じる / " + m + "）";
  }

  function connectFirebase() {
    const cfg = getFirebaseConfig();
    const room = getRoomId();
    if (!cfg || !room) {
      setStatus("off");
      return;
    }
    if (fbRef || connecting) return;
    if (!cfg.databaseURL) { setStatus("error"); return showError("databaseURL 未設定"); }
    if (/[.#$\[\]\/]/.test(room)) { setStatus("error"); return showError("ルームIDに . # $ [ ] / は使えません"); }
    connecting = true;
    setStatus("connecting");
    loadFirebaseSdk(() => ensureApp(cfg, startListening));

    function startListening() {
      connecting = false;
      try {
        if (fbRef) return;
        fbDb = global.firebase.database();
        fbRef = fbDb.ref("rooms/" + room);

        const adopt = { on: meta.room !== room }; // 初めて接続するルームはサーバー側を優先採用
        const handled = { data: false, playback: false };

        fbDb.ref(".info/serverTimeOffset").on("value", (snap) => {
          setServerOffset(snap.val());
        });

        fbDb.ref(".info/connected").on("value", (snap) => {
          fbConnected = !!snap.val();
          if (fbConnected) {
            setStatus("connected");
            touchLastSync();
            awaiting.data = awaiting.playback = true;
            clearTimeout(holdTimer);
            holdTimer = setTimeout(() => {
              awaiting.data = awaiting.playback = false;
              flush();
            }, RECONNECT_HOLD_MS);
          } else {
            clearTimeout(holdTimer);
            awaiting.data = awaiting.playback = false;
            setStatus("connecting");
          }
        });

        fbRef.child("data").on(
          "value",
          (snap) => onRemote("data", snap.val(), adopt, handled),
          (err) => {
            console.error("firebase sync error", err);
            showError(err);
            setStatus("error");
          }
        );
        fbRef.child("playback").on(
          "value",
          (snap) => onRemote("playback", snap.val(), adopt, handled),
          (err) => {
            console.error("firebase sync error", err);
            showError(err);
            setStatus("error");
          }
        );
      } catch (e) {
        console.error("firebase init failed", e);
      showError(e);
        fbRef = null;
        setStatus("error");
        scheduleRetry();
      }
    }
  }

  /** Config が変わっていれば既存の Firebase アプリを破棄して作り直す */
  function ensureApp(cfg, cb) {
    try {
      const fb = global.firebase;
      if (fb.apps && fb.apps.length) {
        const app = fb.app();
        if (app.options && app.options.databaseURL === cfg.databaseURL) return cb();
        app.delete().then(() => {
          fb.initializeApp(cfg);
          cb();
        });
        return;
      }
      fb.initializeApp(cfg);
      cb();
    } catch (e) {
      console.error("firebase init failed", e);
      showError(e);
      connecting = false;
      setStatus("error");
      scheduleRetry();
    }
  }

  function disconnectFirebase() {
    connecting = false;
    clearTimeout(retryTimer);
    if (fbRef) {
      try {
        fbRef.child("data").off();
        fbRef.child("playback").off();
        fbDb.ref(".info/connected").off();
        fbDb.ref(".info/serverTimeOffset").off();
      } catch (e) {}
    }
    fbRef = null;
    fbConnected = false;
    setStatus("off");
  }

  // ---- 受信 ----

  function onRemote(kind, val, adopt, handled) {
    touchLastSync();
    const cur = Store.getState();
    const firstForKind = !handled[kind];
    handled[kind] = true;
    const wasAwaiting = awaiting[kind];
    awaiting[kind] = false;
    // 保留中の送信は、両ノードのサーバー値を見終えたら解放する（下の return 経路でも必ず通す）
    const release = () => {
      if (wasAwaiting && !awaiting.data && !awaiting.playback) {
        clearTimeout(holdTimer);
        flush();
      }
    };
    if (handled.data && handled.playback && adopt.on) {
      adopt.on = false;
      meta.room = getRoomId();
      saveMeta();
    }

    if (!val) {
      // サーバーが空。ローカルに中身があるときだけ初期データとして送る（空データで他端末を消さない）
      if (firstForKind && !isBlank(cur)) {
        if (kind === "data") {
          meta.dataDirty = true;
          meta.dataAt = meta.dataAt || now();
        } else meta.pbDirty = true;
        saveMeta();
        pushKind(kind);
      } else if (firstForKind && kind === "data") {
        adoptLegacy();
      }
      release();
      return;
    }
    if (val.origin === clientId) {
      release();
      return;
    }

    const dirty = kind === "data" ? meta.dataDirty : meta.pbDirty;
    const localAt = kind === "data" ? meta.dataAt : cur.playback.actionAt || 0;
    const remoteAt = val.at || 0;
    // オフライン中などに自分が行った変更の方が新しければ、受け取らずに送り返す
    if (dirty && !(adopt.on && firstForKind) && localAt > remoteAt) {
      pushKind(kind);
      release();
      return;
    }
    if (kind === "data") applyRemoteData(val.state);
    else applyRemotePlayback(val.playback);
    release();
  }

  function applyRemoteData(remoteData) {
    if (!remoteData) return;
    const cur = Store.getState();
    const merged = Object.assign({}, remoteData, { playback: cur.playback, rev: cur.rev });
    applyingRemote = true;
    Store.applyRemote(merged, { force: true });
    applyingRemote = false;
    lastDataJson = JSON.stringify(splitState(Store.getState()).data);
    meta.dataDirty = false;
    saveMeta();
  }

  function applyRemotePlayback(remotePb) {
    if (!remotePb) return;
    const cur = Store.getState();
    const merged = Object.assign({}, cur, { playback: remotePb });
    applyingRemote = true;
    Store.applyRemote(merged, { force: true });
    applyingRemote = false;
    lastPbJson = JSON.stringify(Store.getState().playback);
    meta.pbDirty = false;
    saveMeta();
  }

  /** 旧形式（rooms/<room>/state）のルームを初回のみ取り込む */
  function adoptLegacy() {
    if (!fbRef) return;
    fbRef
      .child("state")
      .once("value")
      .then((snap) => {
        const st = snap.val();
        if (!st || !isBlank(Store.getState())) return;
        const sp = splitState(st);
        applyRemoteData(sp.data);
        if (sp.playback) applyRemotePlayback(sp.playback);
      })
      .catch(() => {});
  }

  // ---- 送信 ----

  /** 未送信の変更があり、接続中で、再接続直後の保留が解けていれば送る。 */
  function flush() {
    if (!fbReady() || awaiting.data || awaiting.playback) return;
    if (meta.dataDirty) pushKind("data");
    if (meta.pbDirty) pushKind("playback");
  }

  /** 1種類のノードを送る（オフライン中は何もしない。dirty のまま保持される）。 */
  function pushKind(kind) {
    if (!fbReady()) return;
    const state = Store.getState();
    if (kind === "data") {
      const sentAt = meta.dataAt || now();
      meta.dataAt = sentAt;
      const sp = splitState(state);
      fbRef
        .child("data")
        .set({ origin: clientId, at: sentAt, ts: serverTs(), state: sp.data })
        .then(() => {
          if (meta.dataAt === sentAt) {
            meta.dataDirty = false;
            saveMeta();
          }
          touchLastSync();
        })
        .catch((e) => { console.warn("data push failed", e); showError(e); });
    } else {
      const pb = state.playback;
      const sentAt = pb.actionAt || now();
      fbRef
        .child("playback")
        .set({ origin: clientId, at: sentAt, ts: serverTs(), playback: pb })
        .then(() => {
          if ((Store.getState().playback.actionAt || 0) === (pb.actionAt || 0)) {
            meta.pbDirty = false;
            saveMeta();
          }
          touchLastSync();
        })
        .catch((e) => { console.warn("playback push failed", e); showError(e); });
    }
  }

  /** ローカル操作による変更を検出して dirty を立て、必要な側だけ送る */
  function onLocalChange(state) {
    const sp = splitState(state);
    const dj = JSON.stringify(sp.data);
    const pj = JSON.stringify(sp.playback);
    let changed = false;
    if (dj !== lastDataJson) {
      lastDataJson = dj;
      meta.dataAt = now();
      meta.dataDirty = true;
      changed = true;
    }
    if (pj !== lastPbJson) {
      lastPbJson = pj;
      meta.pbDirty = true;
      changed = true;
    }
    if (changed) saveMeta();
    if (changed || meta.dataDirty || meta.pbDirty) flush();
  }

  // ---------------- 共有URL（?sync=...） ----------------

  function bytesToB64Url(bytes) {
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function b64UrlToBytes(str) {
    let b64 = String(str).replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }

  /** オブジェクト → UTF-8 → Base64URL */
  function encodeShare(obj) {
    return bytesToB64Url(new TextEncoder().encode(JSON.stringify(obj)));
  }
  /** Base64URL → UTF-8 → オブジェクト（不正なら null） */
  function decodeShare(str) {
    try {
      return JSON.parse(new TextDecoder().decode(b64UrlToBytes(str)));
    } catch (e) {
      return null;
    }
  }

  function validRoom(room) {
    return typeof room === "string" && room.length > 0 && room.length <= 64 && !/[.$#\[\]\/]/.test(room);
  }

  /** QR を軽くするため、Realtime Database の接続に必要なキーだけを残す */
  function compactConfig(cfg) {
    if (!cfg || typeof cfg !== "object" || !cfg.databaseURL) return cfg;
    const out = {};
    SHARE_CONFIG_KEYS.forEach((k) => {
      if (cfg[k]) out[k] = cfg[k];
    });
    return out;
  }

  function validShare(obj) {
    return !!(
      obj &&
      validRoom(obj.room) &&
      obj.config &&
      typeof obj.config === "object" &&
      typeof obj.config.databaseURL === "string" &&
      /^https:\/\//.test(obj.config.databaseURL)
    );
  }

  /** 共有URLを作る。room / config を省略すると保存済みの値を使う。作れなければ null。 */
  function buildShareUrl(room, config) {
    room = room != null ? room : getRoomId();
    config = config != null ? config : getFirebaseConfig();
    const payload = { v: 1, room, config: compactConfig(config) };
    if (!validShare(payload)) return null;
    const url = new URL("index.html", location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set(SHARE_PARAM, encodeShare(payload));
    return url.toString();
  }

  /** ページ読み込み時に ?sync= があれば保存してクエリを消す。適用したら true。 */
  function applyShareParam() {
    let params;
    try {
      params = new URLSearchParams(location.search);
    } catch (e) {
      return false;
    }
    if (!params.has(SHARE_PARAM)) return false;
    const decoded = decodeShare(params.get(SHARE_PARAM));
    params.delete(SHARE_PARAM);
    try {
      const qs = params.toString();
      history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
    } catch (e) {}
    if (!validShare(decoded)) {
      onDomReady(() => global.RB.Util && global.RB.Util.toast("共有URLが正しくないため、同期設定を取り込めませんでした"));
      return false;
    }
    const changedRoom = getRoomId() !== decoded.room;
    setRoomId(decoded.room);
    setFirebaseConfig(decoded.config);
    if (changedRoom) {
      meta.room = "";
      meta.dataDirty = false;
      meta.pbDirty = false;
      saveMeta();
    }
    onDomReady(() => global.RB.Util && global.RB.Util.toast("共有URLから同期設定を取り込みました（ルーム: " + decoded.room + "）"));
    return true;
  }

  function onDomReady(fn) {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn);
    else fn();
  }

  // ---------------- 配線 ----------------

  Store.subscribe((state, info) => {
    if (applyingRemote) return;
    if (!info || info.source !== "local") return; // 他タブ・他端末から取り込んだ変更は再送しない
    broadcastLocal(state);
    onLocalChange(state);
  });

  initBroadcastChannel();
  applyShareParam();
  if (isEnabled()) connectFirebase();

  global.RB = global.RB || {};
  global.RB.Sync = {
    now,
    getStatus,
    onStatusChange(fn) {
      statusListeners.add(fn);
      fn(getStatus());
      return () => statusListeners.delete(fn);
    },
    getRoomId,
    setRoomId,
    getFirebaseConfig,
    setFirebaseConfig,
    getServerOffset() {
      return serverOffsetMs;
    },
    encodeShare,
    decodeShare,
    buildShareUrl,
    validRoom,
    connect() {
      disconnectFirebase();
      connectFirebase();
    },
    disconnect() {
      disconnectFirebase();
    },
  };
})(window);
