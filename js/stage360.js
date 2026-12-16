/* ===========================================================
   stage360.js — 机上リハ用 360度（多視点）ステージビューア
   -----------------------------------------------------------
   ・Three.js (r128, UMD) でアプリ内に 3D ステージを描画
   ・既定備品: ピアノ / 白台（平台・箱馬）/ スクリーン / スタンドマイク（＋演台）
   ・配置はドラッグ移動・回転・削除。シーン(イベント)ごとに localStorage へ保存
   ・視点: 客席 / 俯瞰 / 上手 / 下手 / 自由（ドラッグで回転・ホイールで拡大縮小・自動回転）
   ・外部連携: 配置データを JSON（ダウンロード/コピー）または URL パラメータ
     （?layout=<Base64URL(UTF-8 JSON)>）として外部360度シミュレーターへ引き継ぐ
   座標系: 単位 m。x = 右(客席から見て右=下手側)、z = 客席方向(+)、舞台奥 z=-D/2
   =========================================================== */
(function (global) {
  "use strict";
  const RB = (global.RB = global.RB || {});

  const STAGE = { w: 14, d: 8, h: 0.9 }; // 舞台の幅・奥行き・床高(m)
  const KEY = "runtimeboard_stage360_v1"; // { layouts:{[eventId]:[props]}, externalUrl }
  const DEFAULT_STAGE_PROPS = ["piano", "white_platform", "screen", "mic"];
  const PROP_DEFS = {
    piano: { label: "ピアノ", w: 1.6, d: 2.0, color: 0x15161a },
    white_platform: { label: "白台（平台・箱馬）", w: 1.8, d: 0.9, color: 0xf2f2ee },
    screen: { label: "スクリーン", w: 4.0, d: 0.15, color: 0xe9eef5 },
    mic: { label: "スタンドマイク", w: 0.3, d: 0.3, color: 0x2b2b2f },
    podium: { label: "演台（司会）", w: 0.8, d: 0.6, color: 0x8b5a2b },
  };
  const DEFAULT_LAYOUT = () => [
    { id: "p1", type: "piano", x: -4.2, z: -1.2, rot: 20 },
    { id: "p2", type: "white_platform", x: 1.6, z: -2.4, rot: 0 },
    { id: "p3", type: "white_platform", x: 3.4, z: -2.4, rot: 0 },
    { id: "p4", type: "screen", x: 0, z: -3.7, rot: 0 },
    { id: "p5", type: "mic", x: -1.0, z: 0.8, rot: 0 },
    { id: "p6", type: "mic", x: 1.0, z: 0.8, rot: 0 },
  ];

  const b64 = {
    enc: (s) => btoa(unescape(encodeURIComponent(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
    dec: (s) => decodeURIComponent(escape(atob(s.replace(/-/g, "+").replace(/_/g, "/")))),
  };
  const loadAll = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; } };
  const saveAll = (o) => { try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) {} };

  function mount(root, opts) {
    opts = opts || {};
    const toast = opts.toast || function () {};
    const T = global.THREE;
    if (!T) { root.innerHTML = '<div class="s360-err">Three.js を読み込めませんでした（オフライン？）。ネットワークを確認してください。</div>'; return null; }

    root.classList.add("s360");
    root.innerHTML = `
      <div class="s360-bar">
        <span class="s360-lbl">視点</span>
        <button type="button" data-cam="audience">客席</button><button type="button" data-cam="top">俯瞰</button>
        <button type="button" data-cam="kamite">上手</button><button type="button" data-cam="shimote">下手</button>
        <button type="button" data-cam="free">自由</button>
        <label class="s360-chk"><input type="checkbox" id="s360-auto"> 自動回転(360°)</label>
      </div>
      <div class="s360-wrap"><canvas id="s360-canvas"></canvas><div class="s360-hint">ドラッグ:視点回転 / ホイール:拡大縮小 / 備品をドラッグ:移動</div></div>
      <div class="s360-bar">
        <span class="s360-lbl">備品を追加</span><span id="s360-palette"></span>
      </div>
      <div class="s360-bar" id="s360-sel-bar">
        <span class="s360-lbl" id="s360-sel-name">備品を選択してください</span>
        <button type="button" data-op="rotl">⟲ -15°</button><button type="button" data-op="rotr">⟳ +15°</button>
        <button type="button" data-op="dup">複製</button><button type="button" data-op="del">削除</button>
        <span style="flex:1"></span>
        <button type="button" data-op="reset">既定配置に戻す</button>
      </div>
      <details class="s360-ext" open>
        <summary>外部360度シミュレーターへ連携</summary>
        <div class="s360-bar">
          <input type="text" id="s360-url" placeholder="外部シミュレーターURL（例 https://example.com/sim?layout={data}）" />
          <button type="button" data-op="open">配置を引き継いで開く</button>
        </div>
        <div class="s360-bar">
          <button type="button" data-op="copylink">連携リンクをコピー</button>
          <button type="button" data-op="copyjson">JSONをコピー</button>
          <button type="button" data-op="dljson">JSONを保存</button>
          <label class="s360-file">JSON読込<input type="file" id="s360-file" accept=".json,application/json" hidden></label>
        </div>
        <div class="s360-note">URLに <code>{data}</code> があれば配置データ(Base64URL JSON)に置換、無ければ <code>?layout=</code> を付けます。データ形式は
        <code>{"app":"runtimeboard-stage360","stage":{w,d},"props":[{type,x,z,rot}]}</code>（単位m）。</div>
      </details>`;

    const canvas = root.querySelector("#s360-canvas");
    const renderer = new T.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(2, global.devicePixelRatio || 1));
    const scene = new T.Scene();
    scene.background = new T.Color(0x0b0d12);
    const camera = new T.PerspectiveCamera(45, 16 / 9, 0.1, 200);
    scene.add(new T.HemisphereLight(0xffffff, 0x334455, 0.9));
    const sun = new T.DirectionalLight(0xffffff, 0.8);
    sun.position.set(6, 12, 8);
    scene.add(sun);

    // ---- 会場（舞台・緞帳・アリーナ） ----
    const mat = (c, o) => new T.MeshLambertMaterial(Object.assign({ color: c }, o || {}));
    const stage = new T.Mesh(new T.BoxGeometry(STAGE.w, STAGE.h, STAGE.d), mat(0x7a5a3a));
    stage.position.set(0, STAGE.h / 2, 0);
    scene.add(stage);
    const arena = new T.Mesh(new T.PlaneGeometry(40, 30), mat(0x2a2f38));
    arena.rotation.x = -Math.PI / 2;
    arena.position.set(0, 0, 14 + STAGE.d / 2 - 4);
    scene.add(arena);
    const back = new T.Mesh(new T.BoxGeometry(STAGE.w + 4, 6, 0.2), mat(0x1b1e26));
    back.position.set(0, STAGE.h + 3, -STAGE.d / 2 - 0.1);
    scene.add(back);
    [-1, 1].forEach((sg) => {
      const side = new T.Mesh(new T.BoxGeometry(0.2, 6, STAGE.d), mat(0x1b1e26));
      side.position.set(sg * (STAGE.w / 2 + 0.1), STAGE.h + 3, 0);
      scene.add(side);
      const cur = new T.Mesh(new T.BoxGeometry(1.2, 5, 0.3), mat(0x7a1020));
      cur.position.set(sg * (STAGE.w / 2 - 0.6), STAGE.h + 2.5, STAGE.d / 2 - 0.2);
      scene.add(cur);
    });
    const grid = new T.GridHelper(STAGE.w, STAGE.w, 0x555a66, 0x3a3f4a);
    grid.scale.z = STAGE.d / STAGE.w;
    grid.position.y = STAGE.h + 0.01;
    scene.add(grid);

    // ---- 備品モデル ----
    function box(w, h, d, c, y) {
      const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat(c));
      m.position.y = y;
      return m;
    }
    function buildProp(type) {
      const g = new T.Group();
      if (type === "piano") {
        g.add(box(1.5, 0.9, 1.9, 0x15161a, 0.55));
        g.add(box(1.5, 0.08, 0.5, 0xf4f4f4, 1.0)); // 鍵盤
        const lid = box(1.5, 0.04, 1.5, 0x0d0e11, 1.02); lid.position.z = -0.2; lid.rotation.x = -0.35; g.add(lid);
        [[-0.65, 0.8], [0.65, 0.8], [0, -0.8]].forEach(([x, z]) => { const l = box(0.08, 0.5, 0.08, 0x111111, 0.25); l.position.x = x; l.position.z = z; g.add(l); });
      } else if (type === "white_platform") {
        g.add(box(1.8, 0.4, 0.9, 0xf4f4f0, 0.2));
      } else if (type === "screen") {
        const sc = box(4.0, 2.4, 0.06, 0xf1f5fb, 1.9); g.add(sc);
        g.add(box(4.1, 0.06, 0.1, 0x222222, 3.12)); g.add(box(4.1, 0.06, 0.1, 0x222222, 0.7));
      } else if (type === "mic") {
        g.add(box(0.3, 0.03, 0.3, 0x222226, 0.02));
        const pole = new T.Mesh(new T.CylinderGeometry(0.015, 0.015, 1.4, 10), mat(0x333338)); pole.position.y = 0.72; g.add(pole);
        const head = new T.Mesh(new T.SphereGeometry(0.045, 12, 12), mat(0x111111)); head.position.y = 1.45; g.add(head);
      } else if (type === "podium") {
        g.add(box(0.8, 1.05, 0.6, 0x8b5a2b, 0.53));
      }
      return g;
    }

    // ---- 状態 ----
    const store = loadAll();
    let eventId = opts.eventId || "_default";
    let props = [];
    let sel = null;
    const meshes = new Map();
    const propRoot = new T.Group();
    propRoot.position.y = STAGE.h;
    scene.add(propRoot);
    const $ = (s) => root.querySelector(s);
    const urlInput = $("#s360-url");
    urlInput.value = store.externalUrl || "";

    function persist() {
      store.layouts = store.layouts || {};
      store.layouts[eventId] = props;
      saveAll(store);
    }
    function syncMeshes() {
      meshes.forEach((m, id) => { if (!props.find((p) => p.id === id)) { propRoot.remove(m); meshes.delete(id); } });
      props.forEach((p) => {
        let m = meshes.get(p.id);
        if (!m) { m = buildProp(p.type); m.userData.id = p.id; propRoot.add(m); meshes.set(p.id, m); }
        m.position.x = p.x; m.position.z = p.z; m.rotation.y = (-p.rot * Math.PI) / 180;
        m.traverse((o) => { if (o.material && o.material.emissive) o.material.emissive.setHex(p.id === sel ? 0x1a4a8a : 0x000000); });
      });
      const sp = props.find((p) => p.id === sel);
      $("#s360-sel-name").textContent = sp ? PROP_DEFS[sp.type].label + `（x ${sp.x.toFixed(1)}m / z ${sp.z.toFixed(1)}m / ${sp.rot}°）` : "備品を選択してください";
    }
    function setEvent(id) {
      eventId = id || "_default";
      const saved = store.layouts && store.layouts[eventId];
      props = JSON.parse(JSON.stringify(saved || DEFAULT_LAYOUT()));
      sel = null;
      meshes.forEach((m) => propRoot.remove(m));
      meshes.clear();
      syncMeshes();
    }
    let uidN = 0;
    const newId = () => "p" + Date.now().toString(36) + uidN++;

    // パレット
    $("#s360-palette").innerHTML = Object.keys(PROP_DEFS).map((k) => `<button type="button" data-add="${k}">＋${PROP_DEFS[k].label}</button>`).join("");

    // ---- カメラ（自前オービット） ----
    const cam = { yaw: 0, pitch: 0.35, dist: 15, tx: 0, ty: STAGE.h + 1, tz: 0 };
    const PRESET = {
      audience: { yaw: 0, pitch: 0.28, dist: 15 },
      top: { yaw: 0, pitch: 1.5, dist: 17 },
      kamite: { yaw: -Math.PI / 2 + 0.25, pitch: 0.3, dist: 14 },
      shimote: { yaw: Math.PI / 2 - 0.25, pitch: 0.3, dist: 14 },
      free: { yaw: 0.7, pitch: 0.5, dist: 16 },
    };
    function applyCam() {
      const cp = Math.cos(cam.pitch);
      camera.position.set(cam.tx + cam.dist * cp * Math.sin(cam.yaw), cam.ty + cam.dist * Math.sin(cam.pitch), cam.tz + cam.dist * cp * Math.cos(cam.yaw));
      camera.lookAt(cam.tx, cam.ty, cam.tz);
    }
    let auto = false;

    // ---- 入力（ドラッグ: 備品なら移動 / 空きなら視点） ----
    const ray = new T.Raycaster();
    const ndc = new T.Vector2();
    const plane = new T.Plane(new T.Vector3(0, 1, 0), -STAGE.h);
    let drag = null;
    function pick(ev) {
      const r = canvas.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const hits = ray.intersectObjects(Array.from(meshes.values()), true);
      if (!hits.length) return null;
      let o = hits[0].object;
      while (o && !o.userData.id) o = o.parent;
      return o ? o.userData.id : null;
    }
    function floorPoint(ev) {
      const r = canvas.getBoundingClientRect();
      ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
      ray.setFromCamera(ndc, camera);
      const v = new T.Vector3();
      return ray.ray.intersectPlane(plane, v) ? v : null;
    }
    canvas.addEventListener("pointerdown", (ev) => {
      canvas.setPointerCapture(ev.pointerId);
      const id = pick(ev);
      if (id) {
        sel = id; syncMeshes();
        const p = props.find((q) => q.id === id), fp = floorPoint(ev);
        drag = { kind: "prop", id, ox: fp ? p.x - fp.x : 0, oz: fp ? p.z - fp.z : 0 };
      } else {
        drag = { kind: "cam", x: ev.clientX, y: ev.clientY };
        if (sel) { sel = null; syncMeshes(); }
      }
    });
    canvas.addEventListener("pointermove", (ev) => {
      if (!drag) return;
      if (drag.kind === "cam") {
        cam.yaw -= (ev.clientX - drag.x) * 0.006;
        cam.pitch = Math.max(0.05, Math.min(1.55, cam.pitch + (ev.clientY - drag.y) * 0.005));
        drag.x = ev.clientX; drag.y = ev.clientY;
      } else {
        const fp = floorPoint(ev), p = props.find((q) => q.id === drag.id);
        if (fp && p) {
          p.x = Math.max(-STAGE.w / 2, Math.min(STAGE.w / 2, Math.round((fp.x + drag.ox) * 10) / 10));
          p.z = Math.max(-STAGE.d / 2, Math.min(STAGE.d / 2 + 2, Math.round((fp.z + drag.oz) * 10) / 10));
          syncMeshes();
        }
      }
    });
    const endDrag = () => { if (drag && drag.kind === "prop") persist(); drag = null; };
    canvas.addEventListener("pointerup", endDrag);
    canvas.addEventListener("pointercancel", endDrag);
    canvas.addEventListener("wheel", (ev) => { ev.preventDefault(); cam.dist = Math.max(4, Math.min(40, cam.dist * (1 + ev.deltaY * 0.001))); }, { passive: false });

    // ---- 連携データ ----
    function exportData() {
      return { app: "runtimeboard-stage360", version: 1, eventId, stage: { w: STAGE.w, d: STAGE.d, h: STAGE.h, unit: "m" }, props: props.map((p) => ({ type: p.type, label: PROP_DEFS[p.type].label, x: p.x, z: p.z, rot: p.rot, w: PROP_DEFS[p.type].w, d: PROP_DEFS[p.type].d })) };
    }
    function linkFor(base) {
      const d = b64.enc(JSON.stringify(exportData()));
      if (!base) return null;
      if (base.indexOf("{data}") >= 0) return base.replace("{data}", d);
      return base + (base.indexOf("?") >= 0 ? "&" : "?") + "layout=" + d;
    }
    const copy = async (t, msg) => { try { await navigator.clipboard.writeText(t); toast(msg); } catch (e) { global.prompt("コピーしてください", t); } };

    root.addEventListener("click", (ev) => {
      const b = ev.target.closest("button");
      if (!b) return;
      if (b.dataset.cam) {
        Object.assign(cam, PRESET[b.dataset.cam]);
        auto = b.dataset.cam === "free" ? auto : false;
        $("#s360-auto").checked = auto;
        return;
      }
      if (b.dataset.add) {
        const p = { id: newId(), type: b.dataset.add, x: 0, z: 0, rot: 0 };
        props.push(p); sel = p.id; syncMeshes(); persist(); return;
      }
      const op = b.dataset.op;
      const p = props.find((q) => q.id === sel);
      if (op === "reset") { if (confirm("既定の配置に戻しますか？")) { props = DEFAULT_LAYOUT(); sel = null; syncMeshes(); persist(); } return; }
      if (op === "dljson") { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(exportData(), null, 2)], { type: "application/json" })); a.download = "stage360_layout.json"; a.click(); return; }
      if (op === "copyjson") return copy(JSON.stringify(exportData()), "配置JSONをコピーしました");
      if (op === "copylink") {
        const base = urlInput.value.trim() || location.href.split("#")[0].split("?")[0];
        return copy(linkFor(base), "連携リンクをコピーしました");
      }
      if (op === "open") {
        const base = urlInput.value.trim();
        if (!/^https?:\/\//i.test(base)) return toast("外部シミュレーターのURL（https://…）を入力してください");
        store.externalUrl = base; saveAll(store);
        global.open(linkFor(base), "_blank", "noopener");
        return;
      }
      if (!p) return toast("備品を選択してください");
      if (op === "rotl") p.rot = (p.rot - 15 + 360) % 360;
      if (op === "rotr") p.rot = (p.rot + 15) % 360;
      if (op === "dup") { const c = Object.assign({}, p, { id: newId(), x: p.x + 0.5, z: p.z + 0.5 }); props.push(c); sel = c.id; }
      if (op === "del") { props = props.filter((q) => q.id !== p.id); sel = null; }
      syncMeshes(); persist();
    });
    $("#s360-auto").addEventListener("change", (ev) => (auto = ev.target.checked));
    urlInput.addEventListener("change", () => { store.externalUrl = urlInput.value.trim(); saveAll(store); });
    $("#s360-file").addEventListener("change", async (ev) => {
      const f = ev.target.files[0]; if (!f) return;
      try {
        const j = JSON.parse(await f.text());
        if (!j || !Array.isArray(j.props)) throw new Error("props がありません");
        props = j.props.filter((p) => PROP_DEFS[p.type]).map((p) => ({ id: newId(), type: p.type, x: +p.x || 0, z: +p.z || 0, rot: +p.rot || 0 }));
        sel = null; syncMeshes(); persist(); toast("配置を読み込みました");
      } catch (e) { toast("読み込みに失敗: " + e.message); }
      ev.target.value = "";
    });
    global.addEventListener("keydown", (ev) => {
      if (root.offsetParent === null || /INPUT|TEXTAREA/.test((document.activeElement || {}).tagName || "")) return;
      if ((ev.key === "Delete" || ev.key === "Backspace") && sel) { props = props.filter((q) => q.id !== sel); sel = null; syncMeshes(); persist(); }
    });

    // ---- 描画ループ ----
    function resize() {
      const w = canvas.parentNode.clientWidth || 640;
      const h = Math.round((w * 9) / 16);
      renderer.setSize(w, h, false);
      canvas.style.width = w + "px"; canvas.style.height = h + "px";
      camera.aspect = w / h; camera.updateProjectionMatrix();
    }
    global.addEventListener("resize", resize);
    let raf = 0, running = false;
    function loop() {
      if (!running) return;
      if (auto && !drag) cam.yaw += 0.004;
      applyCam();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    }
    Object.assign(cam, PRESET.free);
    setEvent(eventId);
    return {
      setEvent,
      show() { root.hidden = false; resize(); if (!running) { running = true; loop(); } },
      hide() { running = false; cancelAnimationFrame(raf); root.hidden = true; },
      exportData,
    };
  }

  /** 受け取った ?layout= を読む（外部サイトから戻る/他端末からの連携用） */
  function readLayoutParam() {
    try {
      const q = new URLSearchParams(location.search).get("layout");
      return q ? JSON.parse(b64.dec(q)) : null;
    } catch (e) { return null; }
  }

  RB.Stage360 = { mount, DEFAULT_STAGE_PROPS, PROP_DEFS, readLayoutParam };
})(window);
