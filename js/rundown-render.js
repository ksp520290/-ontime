/* ===========================================================
   rundown-render.js
   進行表の行描画を共通化するヘルパー。
   ・renderCompactRow … 進行表(閲覧)/振り返り 用。司会はキュー"-"、
     副題はアコーディオン（タイトルクリックで開閉）、行高さは半分。
   ・renderFullRow    … エディタ/技術者用/オペレーター 用。
     司会を含む全項目を常時表示する。
   ・renderTechExtras … 技術者用タブ（上手・下手・照明・音響）の
     追加カラム／ツールバーを描画する。
   =========================================================== */

(function (global) {
  const Timer = global.RB.Timer;

  function esc(str) {
    const div = document.createElement("div");
    div.textContent = str == null ? "" : String(str);
    return div.innerHTML;
  }

  function firstLine(text) {
    if (!text) return "";
    const idx = text.indexOf("\n");
    return idx === -1 ? text : text.slice(0, idx) + " …";
  }

  // ---------------- コンパクト行（進行表 / 振り返り） ----------------

  /**
   * opts: { schedule, cueMap, expandedIds:Set, reviewIds:Set(振り返り用), reviewMode:bool }
   */
  function renderCompactRow(e, idx, opts) {
    const schedule = opts.schedule;
    const cueMap = opts.cueMap;

    if (e.type === "block") {
      const openReview = opts.reviewMode && opts.reviewIds.has(e.id);
      return `
        <tr class="block-row compact-row" data-id="${e.id}" data-kind="block">
          <td colspan="5" class="rowclick-target" data-id="${e.id}">${esc(e.title)}</td>
        </tr>
        ${opts.reviewMode ? reviewAccordionRow(e, openReview) : ""}
      `;
    }

    const sch = schedule.get(e.id);
    const isMc = e.type === "mc";
    const cue = isMc ? "-" : cueMap.get(e.id) || "";
    const open = isMc ? opts.expandedIds.has(e.id) : true;
    const openReview = opts.reviewMode && opts.reviewIds.has(e.id);

    const rowClass = [
      "event-row",
      "compact-row",
      isMc ? "mc-row" : "",
      isMc && !open ? "mc-collapsed" : "",
      e.skip ? "skipped" : "",
    ]
      .filter(Boolean)
      .join(" ");

    const titleHtml = isMc
      ? `<span class="mc-toggle" data-toggle-mc="${e.id}">${esc(e.title) || "司会"} <span class="mc-caret">${open ? "▾" : "▸"}</span></span>` +
        (opts.reviewMode ? ` <span class="rowclick-target" data-id="${e.id}" title="振り返りメモ">📝</span>` : "")
      : `<span class="${opts.reviewMode ? "rowclick-target" : ""}" ${opts.reviewMode ? `data-id="${e.id}"` : ""}>${esc(e.title) || "（無題）"}</span>`;

    return `
      <tr class="${rowClass}" data-id="${e.id}">
        <td class="mono cue-cell">${cue}</td>
        <td class="colour-cell"><span class="colour-chip" style="background:${e.colour || "#333"}"></span></td>
        <td class="title-cell">
          ${titleHtml}
          ${isMc ? `<div class="mc-subtitle" style="display:${open ? "block" : "none"}">${esc(e.subtitle)}${e.presenter ? " ／ " + esc(e.presenter) : ""}</div>` : `<div class="subtitle-line">${esc(e.subtitle)}</div>`}
        </td>
        <td class="mono time-cell">${sch ? Timer.formatClock(sch.start) : ""}</td>
        <td class="mono time-cell">${sch ? Timer.formatClock(sch.end) : ""}</td>
      </tr>
      ${opts.reviewMode ? reviewAccordionRow(e, openReview) : ""}
    `;
  }

  function reviewAccordionRow(e, open) {
    return `
      <tr class="review-row" style="display:${open ? "table-row" : "none"}" data-review-for="${e.id}">
        <td colspan="5" style="background:var(--bg-2);padding:10px 14px;">
          <label style="display:block;margin-bottom:4px;">振り返りメモ</label>
          <textarea data-review-field="${e.id}" rows="3" placeholder="反省点・改善点・気づきなど…" style="width:100%;">${esc(e.reviewNote)}</textarea>
        </td>
      </tr>
    `;
  }

  // ---------------- フル行（エディタ / 技術者用 / オペレーター） ----------------

  /**
   * opts: { schedule, cueMap, editable:bool, tabs:{kamite,shimote,lighting,sound}, currentId, tapOpenIds:Set }
   */
  function renderFullRow(e, idx, opts) {
    const schedule = opts.schedule;
    const cueMap = opts.cueMap;

    if (e.type === "block") {
      const extraCols = countExtraCols(opts.tabs) + (opts.showActions !== false ? 1 : 0);
      return `
        <tr class="block-row" data-id="${e.id}">
          <td colspan="${8 + extraCols}">
            ${
              opts.editable
                ? `<input type="text" class="block-title" data-id="${e.id}" value="${esc(e.title)}" placeholder="見出し" style="background:transparent;border:none;color:inherit;font-weight:600;width:100%;" />`
                : esc(e.title)
            }
          </td>
        </tr>`;
    }

    const sch = schedule.get(e.id);
    const isMc = e.type === "mc";
    const cue = isMc ? "-" : cueMap.get(e.id) || "";
    // 進行状況ハイライト（現在: playing / loaded、次: next-up）
    const status = opts.currentId && opts.currentId === e.id ? (opts.playState === "play" ? "playing" : "loaded") : "";
    const nextCls = opts.nextId && opts.nextId === e.id ? "next-up" : "";
    const rowClass = ["event-row", isMc ? "mc-row-full" : "", e.skip ? "skipped" : "", status, nextCls].filter(Boolean).join(" ");

    const ed = opts.editable;

    let html = `<tr class="${rowClass}" data-id="${e.id}">`;
    html += `<td class="mono" style="color:var(--text-2);font-size:11px;width:26px;">${cue}</td>`;
    html += ed
      ? `<td><input type="color" data-field="colour" data-id="${e.id}" value="${e.colour || "#58a6ff"}" /></td>`
      : `<td><span class="colour-chip" style="background:${e.colour || "#333"}"></span></td>`;

    if (ed) {
      html += `<td>
        <input type="text" data-field="title" data-id="${e.id}" value="${esc(e.title)}" placeholder="タイトル" style="font-weight:600;margin-bottom:2px;" />
        <input type="text" data-field="subtitle" data-id="${e.id}" value="${esc(e.subtitle)}" placeholder="副題（任意）" style="font-size:11.5px;color:var(--text-2);" />
      </td>
      <td class="col-presenter"><input type="text" data-field="presenter" data-id="${e.id}" value="${esc(e.presenter)}" placeholder="—" /></td>
      <td class="col-note"><input type="text" data-field="note" data-id="${e.id}" value="${esc(e.note)}" placeholder="—" /></td>
      <td><input type="text" class="mono" data-field="duration" data-id="${e.id}" value="${Timer.formatSeconds(e.duration)}" /></td>`;
    } else {
      html += `<td>
        <div style="font-weight:600;">${esc(e.title) || "（無題）"}</div>
        <div style="font-size:11.5px;color:var(--text-2);">${esc(e.subtitle)}</div>
      </td>
      <td class="col-presenter">${esc(e.presenter)}</td>
      <td class="col-note" style="font-size:12px;color:var(--text-1);">${esc(e.note)}</td>
      <td class="mono">${Timer.formatSeconds(e.duration)}</td>`;
    }

    html += `<td class="mono col-start" style="font-size:12px;color:var(--text-1);">${sch ? Timer.formatClock(sch.start) : ""}</td>`;
    html += `<td class="mono col-end" style="font-size:12px;color:var(--text-1);">${sch ? Timer.formatClock(sch.end) : ""}</td>`;

    // ---- 技術者用タブの追加カラム ----
    if (opts.tabs && opts.tabs.kamite) {
      html += `<td>${memoCell(e, "memoKamite", opts)}</td>`;
    }
    if (opts.tabs && opts.tabs.shimote) {
      html += `<td>${isMc ? curtainButtons(e) : '<span style="color:var(--text-2);">—</span>'}</td>`;
    }
    if (opts.tabs && opts.tabs.lighting) {
      html += `<td>${memoCell(e, "memoLighting", opts)}</td>`;
      html += flagCell(e, "lightIntermission", "幕間", "tgl-violet");
      html += flagCell(e, "lightArena", "アリーナ", "tgl-blue");
      html += flagCell(e, "lightWork", "作業灯", "tgl-amber");
    }
    if (opts.tabs && opts.tabs.sound) {
      html += flagCell(e, "groupMc", "団体司会", "tgl-red");
      html += `<td>${memoCell(e, "soundSource", opts)}</td>`;
      html += `<td>${memoCell(e, "mic", opts)}</td>`;
    }

    if (opts.showActions !== false) {
      html += `<td style="white-space:nowrap;">
        <button class="icon-btn" data-act="skip" data-id="${e.id}" title="${e.skip ? "スキップ解除" : "スキップ"}">${e.skip ? "👁" : "🚫"}</button>
        ${
          opts.skipOnly
            ? ""
            : `<button class="icon-btn" data-act="up" data-id="${e.id}" title="上へ">▲</button>
        <button class="icon-btn" data-act="down" data-id="${e.id}" title="下へ">▼</button>
        <button class="icon-btn warn" data-act="del" data-id="${e.id}" title="削除">✕</button>`
        }
        ${typeof opts.rowActions === "function" ? opts.rowActions(e) : ""}
      </td>`;
    }

    html += `</tr>`;
    return html;
  }

  /**
   * 行DOMを作り直さずに、開始／終了時刻のセルだけを更新する。
   * エディタで入力中（再描画を保留している間）も、後続行の時刻を最新に保つために使う。
   */
  function patchTimes(container, state) {
    const schedule = Timer.buildSchedule(state);
    container.querySelectorAll("tr.event-row[data-id]").forEach((tr) => {
      const sch = schedule.get(tr.dataset.id);
      if (!sch) return;
      const st = tr.querySelector("td.col-start");
      const en = tr.querySelector("td.col-end");
      const a = Timer.formatClock(sch.start);
      const b = Timer.formatClock(sch.end);
      if (st && st.textContent !== a) st.textContent = a;
      if (en && en.textContent !== b) en.textContent = b;
    });
  }

  function countExtraCols(tabs) {
    if (!tabs) return 0;
    let n = 0;
    if (tabs.kamite) n += 1;
    if (tabs.shimote) n += 1;
    if (tabs.lighting) n += 4;
    if (tabs.sound) n += 3;
    return n;
  }

  function memoCell(e, field, opts) {
    const isCurrent = opts.currentId && opts.currentId === e.id;
    const open = isCurrent || (opts.tapOpenIds && opts.tapOpenIds.has(e.id + ":" + field));
    const val = e[field] || "";
    if (!opts.editable && !open) {
      return `<div class="memo-line" data-memo-open="${e.id}:${field}">${esc(firstLine(val)) || '<span style="color:var(--text-2);">—</span>'}</div>`;
    }
    if (!open) {
      return `<div class="memo-line" data-memo-open="${e.id}:${field}">${esc(firstLine(val)) || '<span style="color:var(--text-2);">タップして入力</span>'}</div>`;
    }
    return `<textarea class="memo-textarea" data-memo-field="${field}" data-id="${e.id}" rows="2" placeholder="メモを入力…">${esc(val)}</textarea>`;
  }

  function flagCell(e, field, label, tgl) {
    return `<td><button class="toggle-btn ${tgl} ${e[field] ? "active" : ""}" data-flag="${field}" data-id="${e.id}">${label}</button></td>`;
  }

  /** 行ごとの幕間/アリーナ/作業灯/団体司会ボタンのクリックを受ける（tbody に1回だけ呼ぶ） */
  function bindFlags(container) {
    container.addEventListener("click", (ev) => {
      const b = ev.target.closest("[data-flag]");
      if (!b) return;
      global.RB.Store.update((s) => {
        const e = s.events.find((x) => x.id === b.dataset.id);
        if (e) e[b.dataset.flag] = !e[b.dataset.flag];
      });
    });
  }

  function curtainButtons(e) {
    const cur = e.curtain || "none";
    const opt = (val, label) =>
      `<button class="curtain-btn ${cur === val ? "active" : ""}" data-curtain="${val}" data-id="${e.id}">${label}</button>`;
    return `<div class="curtain-group">${opt("none", "ー")}${opt("up", "上げ")}${opt("down", "下げ")}</div>`;
  }

  // ---------------- 技術者用 ヘッダー行 ----------------

  function techHeaderCells(tabs, editable) {
    let html = `
      <th style="width:26px;">キュー</th>
      <th style="width:18px;">色</th>
      <th>タイトル / 副題</th>
      <th class="col-presenter">出演・担当</th>
      <th class="col-note">メモ</th>
      <th style="width:80px;">所要時間</th>
      <th style="width:64px;">開始</th>
      <th style="width:64px;">終了</th>
    `;
    if (tabs.kamite) html += `<th style="width:180px;">上手メモ</th>`;
    if (tabs.shimote) html += `<th style="width:150px;">緞帳（司会）</th>`;
    if (tabs.lighting)
      html += `<th style="width:160px;">照明メモ</th><th style="width:70px;">幕間</th><th style="width:78px;">アリーナ</th><th style="width:70px;">作業灯</th>`;
    if (tabs.sound) html += `<th style="width:84px;">団体司会</th><th style="width:160px;">音源</th><th style="width:160px;">マイク</th>`;
    html += `<th style="width:120px;"></th>`;
    return html;
  }


  // ---------------- 現在 / 次 ピン留めステータスバー ----------------

  function excerpt(text, max) {
    if (!text) return "";
    const line = String(text).split("\n")[0].trim();
    const more = line.length > max || String(text).includes("\n");
    return line.slice(0, max) + (more ? " …" : "");
  }

  /**
   * 照明・音響・舞台袖スタッフ向けの固定ステータスバー。
   * mountEl に CURRENT（キュー番号・タイトル・残り時間・照明/音響状態）と
   * NEXT（次キューの担当・各メモの要点）を描画する。戻り値の update(state) を
   * Store.subscribe と 250ms 程度の setInterval の両方から呼ぶこと。
   * 残り時間は Timer.computeTiming（Sync.now 基準）から端末ごとに算出する。
   */
  function mountPinBar(mountEl) {
    mountEl.classList.add("pinbar");
    mountEl.innerHTML = `
      <div class="pin-current">
        <div class="pin-label">CURRENT <span class="pin-pbstate badge" data-pin="pbstate"><span class="dot"></span><span data-pin="pbstate-text">停止中</span></span></div>
        <div class="pin-row">
          <div class="pin-cue" data-pin="cue">—</div>
          <div class="pin-main">
            <div class="pin-title" data-pin="title">キュー未選択</div>
            <div class="pin-sub" data-pin="sub">&nbsp;</div>
          </div>
          <div class="pin-timer idle" data-pin="timer">--:--</div>
        </div>
        <div class="pin-chips">
          <span class="pin-chip violet" data-pin-chip="lighting.intermission">幕間</span>
          <span class="pin-chip blue" data-pin-chip="lighting.arena">アリーナ</span>
          <span class="pin-chip amber" data-pin-chip="lighting.worklight">作業灯</span>
          <span class="pin-chip red" data-pin-chip="sound.mcMic">司会マイク</span>
        </div>
      </div>
      <div class="pin-next">
        <div class="pin-label">NEXT <span class="pin-next-in" data-pin="next-in"></span></div>
        <div class="pin-next-body" data-pin="next-body"></div>
      </div>`;
    const q = (k) => mountEl.querySelector(`[data-pin="${k}"]`);
    const els = {
      cue: q("cue"),
      title: q("title"),
      sub: q("sub"),
      timer: q("timer"),
      pbstate: q("pbstate"),
      pbstateText: q("pbstate-text"),
      nextIn: q("next-in"),
      nextBody: q("next-body"),
    };
    const chips = Array.from(mountEl.querySelectorAll("[data-pin-chip]"));
    let lastNextHtml = null;

    function update(state) {
      const timing = Timer.computeTiming(state);
      const cueMap = Timer.buildCueNumbers(state);
      const pb = state.playback.state;
      const ev = timing.event;

      els.cue.textContent = ev ? (ev.type === "mc" ? "-" : cueMap.get(ev.id) || "—") : "—";
      els.title.textContent = ev ? ev.title || "（無題）" : "キュー未選択";
      els.sub.textContent = ev ? ev.subtitle || ev.presenter || "\u00A0" : "\u00A0";
      els.timer.textContent = ev ? Timer.formatSeconds(timing.remaining, { forceHours: timing.duration >= 3600 }) : "--:--";
      els.timer.className = "pin-timer " + (!ev || pb === "stop" ? "idle" : timing.overtime ? "danger" : timing.remaining < 30 ? "warn" : "");
      els.pbstateText.textContent = { stop: "停止中", play: "進行中", pause: "一時停止中" }[pb] || "停止中";
      els.pbstate.classList.toggle("on-air", pb === "play");

      chips.forEach((c) => {
        const [grp, key] = c.dataset.pinChip.split(".");
        c.classList.toggle("active", !!(state[grp] && state[grp][key]));
      });

      // NEXT
      const nxt = Timer.nextPlayable(state, state.playback.loadedId);
      let html = "";
      if (nxt) {
        const nCue = nxt.type === "mc" ? "-" : cueMap.get(nxt.id) || "—";
        const notes = [
          ["上手", nxt.memoKamite],
          ["照明", nxt.memoLighting],
          ["音源", nxt.soundSource],
          ["マイク", nxt.mic],
        ]
          .filter((n) => n[1])
          .map((n) => `<span class="pin-note"><b>${n[0]}</b>${esc(excerpt(n[1], 26))}</span>`)
          .join("");
        html = `
          <div class="pin-row">
            <div class="pin-cue next">${nCue}</div>
            <div class="pin-main">
              <div class="pin-title next">${esc(nxt.title) || "（無題）"}</div>
              <div class="pin-sub">${esc(nxt.presenter) || "&nbsp;"}</div>
            </div>
          </div>
          <div class="pin-notes">${notes || '<span class="pin-note none">メモなし</span>'}</div>`;
      } else {
        html = `<div class="pin-sub">（進行表の終端です）</div>`;
      }
      if (html !== lastNextHtml) {
        els.nextBody.innerHTML = html;
        lastNextHtml = html;
      }
      // 「次のキューまであと◯秒」= 現キューの残り時間
      if (ev && nxt && pb !== "stop") {
        els.nextIn.textContent = timing.overtime ? "（現キュー超過中）" : "あと " + Timer.formatSeconds(timing.remaining);
        els.nextIn.className = "pin-next-in " + (timing.overtime ? "danger" : timing.remaining < 30 ? "warn" : "");
      } else {
        els.nextIn.textContent = "";
        els.nextIn.className = "pin-next-in";
      }
    }
    return { update };
  }

  global.RB = global.RB || {};
  global.RB.Rundown = {
    escapeHtml: esc,
    renderCompactRow,
    renderFullRow,
    techHeaderCells,
    countExtraCols,
    bindFlags,
    patchTimes,
    mountPinBar,
  };
})(window);
