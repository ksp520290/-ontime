/* ===========================================================
   integrations.js — Google カレンダー / Google Classroom 連携
   -----------------------------------------------------------
   認証: Google Identity Services（GIS）の OAuth 2.0 トークンモデル（ブラウザのみ・サーバ不要）
   API : Calendar API v3 (events.insert / patch / list)
         Classroom API v1 (courses.list / courses.announcements.create)
   設定: クライアントID等は localStorage(rb_google_cfg) に保存。ソースへ直書きしない。
   手順は README の「Google連携セットアップ」を参照。
   =========================================================== */
(function (global) {
  "use strict";
  const RB = (global.RB = global.RB || {});
  const CFG_KEY = "rb_google_cfg";
  const SCOPES = {
    calendar: "https://www.googleapis.com/auth/calendar.events",
    classroom: "https://www.googleapis.com/auth/classroom.announcements https://www.googleapis.com/auth/classroom.courses.readonly",
  };

  const loadCfg = () => { try { return JSON.parse(localStorage.getItem(CFG_KEY)) || {}; } catch (e) { return {}; } };
  const saveCfg = (c) => { try { localStorage.setItem(CFG_KEY, JSON.stringify(c)); } catch (e) {} };
  const getCfg = () => Object.assign({ clientId: "", calendarId: "primary", courseId: "" }, loadCfg());
  function setCfg(patch) { saveCfg(Object.assign(getCfg(), patch)); }

  // ---------------- 認証 ----------------
  let gisPromise = null;
  function loadGis() {
    if (global.google && global.google.accounts && global.google.accounts.oauth2) return Promise.resolve();
    if (gisPromise) return gisPromise;
    gisPromise = new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = "https://accounts.google.com/gsi/client";
      s.async = true;
      s.onload = () => res();
      s.onerror = () => { gisPromise = null; rej(new Error("Google認証スクリプトを読み込めませんでした（オフライン？）")); };
      document.head.appendChild(s);
    });
    return gisPromise;
  }

  const tokens = {}; // scopeKey -> { token, exp }
  async function getToken(kind) {
    const cfg = getCfg();
    if (!cfg.clientId) throw new Error("OAuthクライアントIDが未設定です（設定欄に入力して保存してください）");
    const t = tokens[kind];
    if (t && t.exp > Date.now() + 30000) return t.token;
    await loadGis();
    return new Promise((resolve, reject) => {
      const client = global.google.accounts.oauth2.initTokenClient({
        client_id: cfg.clientId,
        scope: SCOPES[kind],
        callback: (resp) => {
          if (resp.error) return reject(new Error("認証に失敗: " + (resp.error_description || resp.error)));
          tokens[kind] = { token: resp.access_token, exp: Date.now() + (resp.expires_in || 3600) * 1000 };
          resolve(resp.access_token);
        },
        error_callback: (err) => reject(new Error("認証が中断されました: " + (err && err.type ? err.type : "unknown"))),
      });
      client.requestAccessToken({ prompt: t ? "" : "consent" });
    });
  }
  function signOut() {
    Object.keys(tokens).forEach((k) => {
      try { global.google.accounts.oauth2.revoke(tokens[k].token, () => {}); } catch (e) {}
      delete tokens[k];
    });
  }

  async function api(kind, url, opt) {
    const token = await getToken(kind);
    const res = await fetch(url, Object.assign({}, opt, {
      headers: Object.assign({ Authorization: "Bearer " + token, "Content-Type": "application/json" }, (opt && opt.headers) || {}),
    }));
    if (res.status === 401) { delete tokens[kind]; throw new Error("認証の期限が切れました。もう一度お試しください"); }
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) {}
    if (!res.ok) {
      const msg = (json && json.error && (json.error.message || json.error.status)) || res.status + " " + res.statusText;
      throw new Error(msg + (res.status === 403 ? "（APIが有効化されているか、テストユーザー登録を確認）" : ""));
    }
    return json;
  }

  // ---------------- Google カレンダー ----------------
  const pad = (n) => String(n).padStart(2, "0");
  function addDay(dateStr) {
    const d = new Date(dateStr + "T00:00:00");
    d.setDate(d.getDate() + 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  const tz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Tokyo";

  /**
   * 予定を Google カレンダーへ登録（同じ key があれば更新＝重複しない）
   * @param {Object} d { date:"YYYY-MM-DD", title, text?, startTime?:"HH:MM", endTime?:"HH:MM", key?, reminderMinutes? }
   * @returns {Promise<{ok:boolean,status:string,id?:string,link?:string,message?:string}>}
   */
  async function syncToGoogleCalendar(d) {
    try {
      if (!d || !d.date) throw new Error("日付がありません");
      const cal = encodeURIComponent(getCfg().calendarId || "primary");
      const base = `https://www.googleapis.com/calendar/v3/calendars/${cal}/events`;
      const key = d.key || `${d.date}|${d.title || ""}`;
      const body = { summary: d.title || "（無題）", description: d.text || "", extendedProperties: { private: { rbKey: key } } };
      if (d.startTime) {
        const end = d.endTime && d.endTime > d.startTime ? d.endTime : d.startTime;
        body.start = { dateTime: `${d.date}T${d.startTime}:00`, timeZone: tz() };
        body.end = { dateTime: `${d.date}T${end}:00`, timeZone: tz() };
        if (end === d.startTime) { const [h, m] = d.startTime.split(":").map(Number); const t = h * 60 + m + 30; body.end.dateTime = `${d.date}T${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}:00`; }
      } else {
        body.start = { date: d.date };
        body.end = { date: addDay(d.date) };
      }
      if (d.reminderMinutes != null) body.reminders = { useDefault: false, overrides: [{ method: "popup", minutes: d.reminderMinutes }] };
      const found = await api("calendar", `${base}?privateExtendedProperty=${encodeURIComponent("rbKey=" + key)}&maxResults=1&showDeleted=false`);
      let ev;
      if (found && found.items && found.items[0]) ev = await api("calendar", `${base}/${found.items[0].id}`, { method: "PATCH", body: JSON.stringify(body) });
      else ev = await api("calendar", base, { method: "POST", body: JSON.stringify(body) });
      return { ok: true, status: found && found.items && found.items[0] ? "updated" : "created", id: ev.id, link: ev.htmlLink };
    } catch (e) {
      return { ok: false, status: "error", message: e.message };
    }
  }

  // ---------------- Google Classroom ----------------
  async function listClassroomCourses() {
    const out = [];
    let tok = "";
    do {
      const r = await api("classroom", "https://classroom.googleapis.com/v1/courses?courseStates=ACTIVE&teacherId=me&pageSize=100" + (tok ? "&pageToken=" + tok : ""));
      (r.courses || []).forEach((c) => out.push({ id: c.id, name: c.name + (c.section ? "（" + c.section + "）" : "") }));
      tok = r.nextPageToken || "";
    } while (tok);
    return out;
  }

  /**
   * 連絡事項を Classroom のストリームへお知らせとして投稿（draft:true で下書き）
   * @param {Object} a { text, courseId?, draft?:boolean }
   */
  async function postToGoogleClassroom(a) {
    try {
      const courseId = (a && a.courseId) || getCfg().courseId;
      if (!courseId) throw new Error("投稿先のクラスが未選択です");
      if (!a || !String(a.text || "").trim()) throw new Error("投稿する本文が空です");
      const r = await api("classroom", `https://classroom.googleapis.com/v1/courses/${encodeURIComponent(courseId)}/announcements`, {
        method: "POST",
        body: JSON.stringify({ text: String(a.text).slice(0, 30000), state: a.draft ? "DRAFT" : "PUBLISHED" }),
      });
      return { ok: true, status: a.draft ? "draft" : "posted", id: r.id, link: r.alternateLink };
    } catch (e) {
      return { ok: false, status: "error", message: e.message };
    }
  }

  // ---------------- アプリのデータ → 連携用データ ----------------
  /** 進行表（本番）をカレンダー用イベントに変換。perCue=true で各キューを個別イベント化 */
  function rundownToCalendar(state, date, perCue) {
    const T = RB.Timer;
    const sch = T.buildSchedule(state);
    const hm = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
    const evs = state.events.filter((e) => e.type !== "block" && !e.skip && sch.get(e.id));
    if (!evs.length) return [];
    const title = (state.project && state.project.title) || "本番";
    const lines = evs.map((e) => `${hm(sch.get(e.id).start)}  ${e.title || "（無題）"}${e.presenter ? " ／ " + e.presenter : ""}`);
    const list = [{ date, title: `【本番】${title}`, text: lines.join("\n"), startTime: hm(sch.get(evs[0].id).start), endTime: hm(sch.get(evs[evs.length - 1].id).end), key: `rb-run|${date}|${title}` }];
    if (perCue) evs.filter((e) => e.type === "event").forEach((e) => list.push({ date, title: `${e.title || "（無題）"}`, text: [e.presenter, e.note].filter(Boolean).join("\n"), startTime: hm(sch.get(e.id).start), endTime: hm(sch.get(e.id).end), key: `rb-cue|${date}|${e.id}` }));
    return list;
  }

  /** 日付の予定＋連携事項を、Classroom 向けのお知らせ文に整形 */
  function formatAnnouncement(state, dateKey, opts) {
    opts = opts || {};
    const day = (state.schedule.calendar || {})[dateKey] || {};
    const w = ["日", "月", "火", "水", "木", "金", "土"];
    const head = dateKey ? (() => { const d = new Date(dateKey + "T00:00:00"); return `${d.getMonth() + 1}/${d.getDate()}（${w[d.getDay()]}）`; })() : "";
    const out = [];
    out.push(`【連絡】${head} ${day.title || ""}`.trim());
    if (day.body) out.push("", day.body.trim());
    if (opts.coop !== false) {
      const coop = state.schedule.coop || [];
      if (coop.length) {
        out.push("", "■ 連携・共有事項");
        const owners = [...new Set(coop.map((c) => c.owner || "未分類"))];
        owners.forEach((o) => { out.push(`［${o}］`); coop.filter((c) => (c.owner || "未分類") === o).forEach((c) => out.push(`・${c.text}`)); });
      }
    }
    if (opts.todos) {
      const todos = (state.schedule.todos || []).filter((t) => !t.done);
      if (todos.length) { out.push("", "■ 未完了のやること"); todos.forEach((t) => out.push(`・${t.text}`)); }
    }
    out.push("", "よろしくお願いします。");
    return out.join("\n");
  }

  global.syncToGoogleCalendar = syncToGoogleCalendar;
  global.postToGoogleClassroom = postToGoogleClassroom;
  RB.Integrations = { getCfg, setCfg, getToken, signOut, listClassroomCourses, syncToGoogleCalendar, postToGoogleClassroom, rundownToCalendar, formatAnnouncement, SCOPES };
})(window);
