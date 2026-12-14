/* ===========================================================
   integrations.js — 外部ツール連携の「拡張準備」（※未実装）
   -----------------------------------------------------------
   Googleカレンダー / Google Classroom 連携は現在未実装です。
   UI（ボタン）と、将来実装するときの差し込み口だけを用意しています。
   実装するときは、下の 2 つの関数の TODO を埋め、
   INTEGRATIONS_CONFIG の enabled を true にしてください。
   =========================================================== */

(function (global) {
  "use strict";
  const RB = (global.RB = global.RB || {});

  /** 未実装時にユーザーへ見せる案内文 */
  const PENDING_MESSAGE = "※Googleカレンダー連携およびGoogle Classroom自動投稿機能は現在未実装です";

  /**
   * 将来用の設定の枠。認証方式（OAuth など）は実装時に決める。
   * ここにはクライアントIDなどの秘密情報を直書きしないこと。
   */
  const INTEGRATIONS_CONFIG = {
    googleCalendar: {
      enabled: false, // 実装完了後に true
      calendarId: null, // 例: "primary"
      scopes: [], // 例: ["https://www.googleapis.com/auth/calendar.events"]
    },
    googleClassroom: {
      enabled: false, // 実装完了後に true
      courseId: null,
      scopes: [], // 例: ["https://www.googleapis.com/auth/classroom.announcements"]
    },
  };

  /**
   * 【未実装】予定を Google カレンダーへ登録する。
   * @param {Object} scheduleData 予定データ（想定）
   *   { date: "YYYY-MM-DD", title: string, text?: string, startTime?: "HH:MM", endTime?: "HH:MM" }
   * @returns {{ ok: boolean, status: string }} 未実装の間は常に not_implemented
   */
  function syncToGoogleCalendar(scheduleData) {
    /* TODO: 未実装 — Google Calendar API（events.insert）で scheduleData を登録する */
    return { ok: false, status: "not_implemented" };
  }

  /**
   * 【未実装】連絡事項を Google Classroom へ投稿する。
   * @param {Object} announcementData 連絡事項データ（想定）
   *   { text: string, owner?: string, courseId?: string }
   * @returns {{ ok: boolean, status: string }} 未実装の間は常に not_implemented
   */
  function postToGoogleClassroom(announcementData) {
    /* TODO: 未実装 — Classroom API（courses.announcements.create）で announcementData を投稿する */
    return { ok: false, status: "not_implemented" };
  }

  global.syncToGoogleCalendar = syncToGoogleCalendar;
  global.postToGoogleClassroom = postToGoogleClassroom;
  RB.Integrations = { PENDING_MESSAGE, INTEGRATIONS_CONFIG, syncToGoogleCalendar, postToGoogleClassroom };
})(window);
