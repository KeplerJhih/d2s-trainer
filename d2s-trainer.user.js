// ==UserScript==
// @name         D2 Survivors 修改器（僅限 PvE）
// @namespace    kepler.d2s.trainer
// @version      0.3.1
// @description  無敵 / 技能冷卻倍率 / 傷害、移速、金幣、經驗倍率，附全局開關。PvP、挑戰模式自動停用；作弊局不上傳天梯。
// @match        https://diablo.game155.com/play/*
// @run-at       document-start
// @grant        none
// @homepageURL  https://github.com/KeplerJhih/d2s-trainer
// @updateURL    https://raw.githubusercontent.com/KeplerJhih/d2s-trainer/main/d2s-trainer.user.js
// @downloadURL  https://raw.githubusercontent.com/KeplerJhih/d2s-trainer/main/d2s-trainer.user.js
// ==/UserScript==


(function () {
  'use strict';
  const TAG = '[D2T]';
  const log = (...a) => console.log(TAG, ...a);

  // ---------------- 設定 ----------------
  const DEFAULTS = {
    master: true,      // 全局開關
    god: false,        // 無敵
    noCd: false,       // 技能無冷卻（覆蓋 cdMult）
    cdMult: 1,         // 冷卻倍率 0~1
    dmgMult: 1,        // 對怪傷害倍率
    speedMult: 1,      // 移動速度倍率
    goldMult: 1,       // 金幣倍率
    xpMult: 1,         // 經驗倍率
    open: false,       // 面板是否展開
  };
  let S;
  try { S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('d2t:settings') || '{}')); }
  catch { S = Object.assign({}, DEFAULTS); }
  const save = () => { try { localStorage.setItem('d2t:settings', JSON.stringify(S)); } catch {} };

  // ---------------- 狀態擷取 ----------------
  // 遊戲每幀都會用狀態物件當 WeakMap 的 key（例：WS.set(state, state.time)），從這裡撈出來。
  let state = null;
  let tainted = false; // 這一局有沒有用過修改功能
  const origSet = WeakMap.prototype.set;
  WeakMap.prototype.set = function (k, v) {
    if (k && k !== state && typeof k === 'object' && typeof k.time === 'number' &&
        k.player && typeof k.player === 'object' && 'maxLife' in k.player) {
      state = k;
      tainted = false;
      log('抓到遊戲狀態 keys: ' + Object.keys(k).join(','));
      log('玩家欄位 keys: ' + Object.keys(k.player).join(','));
      reported = false;
    }
    return origSet.call(this, k, v);
  };

  // PvP / 挑戰模式時全部停用
  const restricted = () => {
    try {
      const g = globalThis.d2Game;
      return !!(window.__D2_PVP?.active || window.__D2_CHALLENGE?.active ||
        g?.save?.challenge || g?._inChallengeSandbox ||
        state?.save?.challenge || state?._inChallengeSandbox);
    } catch { return true; }
  };
  const on = () => S.master && !restricted();
  const mult = (m) => (on() ? m : 1);

  // ---------------- 屬性包裝工具 ----------------
  // 把物件上的某個欄位換成 getter/setter，保留原本的值在 raw 裡。
  const wrapped = new WeakMap(); // obj -> Set(keys)
  function wrap(obj, key, get, set) {
    let ks = wrapped.get(obj);
    if (!ks) { ks = new Set(); wrapped.set(obj, ks); }
    if (ks.has(key)) return;
    const d = Object.getOwnPropertyDescriptor(obj, key);
    if (d && (!d.configurable || d.get)) return;
    const box = { raw: obj[key] };
    Object.defineProperty(obj, key, {
      configurable: true, enumerable: true,
      get: () => get(box),
      set: (v) => set(box, v),
    });
    ks.add(key);
  }

  // ---------------- 各功能 ----------------
  function patchPlayer(p) {
    // 無敵：開啟時忽略扣血
    wrap(p, 'life',
      (b) => b.raw,
      (b, v) => {
        if (on() && S.god && typeof v === 'number' && v < b.raw) { tainted = true; return; }
        b.raw = v;
      });
    // 移動速度：讀取時乘倍率，寫回時除回去，避免遊戲的 speed *= 比例 疊加出錯
    if ('speed' in p) wrap(p, 'speed',
      (b) => b.raw * mult(S.speedMult),
      (b, v) => { b.raw = v / mult(S.speedMult); });
  }

  // 金幣、經驗：遊戲掉落物在 state.pickups，kind 為 `gold` / `xp`，撿起時讀 value
  function patchPickup(o) {
    if (!o || typeof o !== 'object' || !('value' in o)) return;
    const key = o.kind === 'xp' ? 'xpMult' : o.kind === 'gold' ? 'goldMult' : null;
    if (!key) return;
    wrap(o, 'value',
      (b) => (typeof b.raw === 'number' ? b.raw * mult(S[key]) : b.raw),
      (b, v) => { b.raw = v; });
  }

  // 技能：遊戲每幀執行 state.held = loadout.skills，攔這個指派就能拿到技能陣列
  function hookHeld(st) {
    wrap(st, 'held',
      (b) => b.raw,
      (b, v) => {
        b.raw = v;
        if (Array.isArray(v)) for (const o of v) if (isSkill(o)) patchSkill(o);
      });
  }

  // 技能冷卻：冷卻被重新設高（= 剛施放）時，只保留 cdMult 比例
  function patchSkill(o) {
    wrap(o, 'cooldown',
      (b) => b.raw,
      (b, v) => {
        if (on() && typeof v === 'number' && v > b.raw) {
          const m = S.noCd ? 0 : S.cdMult;
          if (m !== 1) { tainted = true; v = b.raw + (v - b.raw) * m; }
        }
        b.raw = v;
      });
  }

  // 對怪傷害：遊戲的傷害公式和擊殺判定都會乘上 monster.doom（預設 1），從這裡放大
  function patchMonster(m) {
    wrap(m, 'doom',
      (b) => (b.raw ?? 1) * mult(S.dmgMult),
      (b, v) => { b.raw = v; });
  }

  // 在狀態物件裡找技能、怪物陣列
  function isSkill(o) { return !!o && typeof o === 'object' && 'id' in o && 'level' in o && 'cooldown' in o; }
  const isMonster = (o) => o && typeof o === 'object' && 'life' in o && 'resist' in o && o !== state?.player;
  let reported = false;
  let lastWalk = 0;
  function scan() {
    if (!state) return;
    patchPlayer(state.player);
    hookHeld(state);
    if (Array.isArray(state.held)) for (const o of state.held) if (isSkill(o)) patchSkill(o);
    if (Array.isArray(state.pickups)) for (const o of state.pickups) patchPickup(o);
    // 每 0.5 秒深度走訪一次狀態物件（最多 4 層），找技能與怪物
    const now = performance.now();
    if (now - lastWalk < 500) return;
    lastWalk = now;
    let nSkill = 0, nMon = 0;
    const paths = new Set();
    const seen = new WeakSet();
    const walk = (v, depth, path) => {
      if (!v || typeof v !== 'object' || seen.has(v) || depth > 4) return;
      if (v instanceof Node || v === window) return;
      seen.add(v);
      if (v !== state && isSkill(v)) { patchSkill(v); nSkill++; paths.add('技能@' + path); return; }
      if (depth > 0 && isMonster(v)) { patchMonster(v); nMon++; paths.add('怪物@' + path.replace(/\[\d+\]/g, '[]')); return; }
      const it = Array.isArray(v) ? v.map((x, i) => [i, x])
        : (v instanceof Map || v instanceof Set) ? [...v.values()].map((x, i) => [i, x])
        : Object.keys(v).map((k) => { try { return [k, v[k]]; } catch { return [k, null]; } });
      if (it.length > 3000) return;
      for (const [k, x] of it) walk(x, depth + 1, typeof k === 'number' ? path + '[' + k + ']' : path + '.' + k);
    };
    walk(state, 0, 'state');
    if (!reported) {
      reported = true;
      const h = state.held;
      log(`技能 ${nSkill} 個、怪物 ${nMon} 隻已接管｜held=${Array.isArray(h) ? h.length + '個:' + (h[0] ? Object.keys(h[0]).join('/') : '') : typeof h}｜pickups=${state.pickups?.length ?? '-'}｜位置: ` + [...paths].slice(0, 12).join(' , '));
    }
  }

  // 每幀掃描（只在分頁前景時跑，跟遊戲同步）
  function tick() {
    try { scan(); if (on() && (S.god || S.noCd || S.cdMult !== 1 || S.dmgMult !== 1 ||
      S.speedMult !== 1 || S.goldMult !== 1 || S.xpMult !== 1)) tainted = true; } catch (e) { log('scan error', e); }
    try { render(); } catch {}
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // ---------------- 作弊局不上傳天梯 ----------------
  const blockLb = (url, method) => tainted && /\/api\/leaderboard/.test(String(url)) && String(method || 'GET').toUpperCase() !== 'GET';
  const origFetch = window.fetch;
  window.fetch = function (input, init) {
    const url = typeof input === 'string' ? input : input?.url;
    const method = init?.method || input?.method;
    if (blockLb(url, method)) {
      log('已攔下本局天梯上傳');
      return Promise.resolve(new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return origFetch.apply(this, arguments);
  };
  const xo = XMLHttpRequest.prototype.open, xs = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) { this.__d2t = [m, u]; return xo.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function () {
    if (this.__d2t && blockLb(this.__d2t[1], this.__d2t[0])) { log('已攔下本局天梯上傳（XHR）'); return; }
    return xs.apply(this, arguments);
  };

  // ---------------- 面板 ----------------
  let panel;
  const sliders = [
    ['cdMult', '冷卻倍率', 0, 1, 0.05],
    ['dmgMult', '傷害倍率', 0.5, 20, 0.5],
    ['speedMult', '移速倍率', 0.5, 3, 0.1],
    ['goldMult', '金幣倍率', 1, 20, 1],
    ['xpMult', '經驗倍率', 1, 20, 1],
  ];
  function build() {
    panel = document.createElement('div');
    panel.id = 'd2t-panel';
    panel.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647;' +
      'background:rgba(15,10,5,.92);border:1px solid #8a6d3b;border-radius:6px;color:#e8d9b0;' +
      'font:12px/1.5 system-ui,sans-serif;user-select:none';
    panel.innerHTML = `
      <div id="d2t-head" title="點一下展開／收合（F9）" style="display:flex;gap:8px;justify-content:space-between;align-items:center;padding:5px 10px;cursor:pointer">
        <span><span id="d2t-dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px"></span><b style="color:#d4a017">修改器</b></span>
        <span id="d2t-status"></span><span id="d2t-arrow"></span></div>
      <div id="d2t-main" style="width:220px;padding:0 10px 10px">
      <label style="display:flex;gap:6px;font-weight:bold"><input type="checkbox" data-k="master">全局開關（F8）</label>
      <div id="d2t-body">
        <label style="display:flex;gap:6px"><input type="checkbox" data-k="god">無敵</label>
        <label style="display:flex;gap:6px"><input type="checkbox" data-k="noCd">技能無冷卻</label>
        ${sliders.map(([k, n, a, b, s]) => `
          <div style="margin-top:4px">${n} <span data-v="${k}"></span>
          <input type="range" data-k="${k}" min="${a}" max="${b}" step="${s}" style="width:100%"></div>`).join('')}
        <button id="d2t-reset" style="margin-top:6px;width:100%">倍率全部重設為 1</button>
      </div></div>`;
    panel.querySelector('#d2t-head').onclick = (e) => { e.stopPropagation(); S.open = !S.open; save(); };
    // 點面板時不要讓遊戲收到滑鼠／鍵盤事件
    for (const ev of ['keydown', 'mousedown', 'pointerdown', 'click', 'wheel'])
      panel.addEventListener(ev, (e) => e.stopPropagation());
    panel.addEventListener('input', (e) => {
      const k = e.target.dataset.k; if (!k) return;
      S[k] = e.target.type === 'checkbox' ? e.target.checked : parseFloat(e.target.value);
      save();
    });
    panel.querySelector('#d2t-reset').onclick = () => {
      for (const [k] of sliders) S[k] = k === 'cdMult' ? 1 : 1;
      save();
    };
    document.documentElement.appendChild(panel);
  }
  function render() {
    if (!panel) { if (document.body) build(); else return; }
    panel.querySelector('#d2t-main').style.display = S.open ? 'block' : 'none';
    panel.querySelector('#d2t-arrow').textContent = S.open ? '▲' : '▼';
    for (const el of panel.querySelectorAll('[data-k]')) {
      const k = el.dataset.k;
      if (document.activeElement === el) continue;
      if (el.type === 'checkbox') el.checked = !!S[k]; else el.value = S[k];
    }
    for (const el of panel.querySelectorAll('[data-v]')) el.textContent = `×${S[el.dataset.v]}`;
    panel.querySelector('#d2t-body').style.opacity = S.master ? '1' : '.4';
    const st = panel.querySelector('#d2t-status');
    st.textContent = !state ? '等待開局' : restricted() ? 'PvP/挑戰：已停用' : S.master ? (tainted ? '作用中·不上榜' : '作用中') : '已關閉';
    const live = state && !restricted() && S.master;
    st.style.color = live ? '#7fd16b' : '#9c8a66';
    // 收合時狀態文字只留圓點，省空間
    st.style.display = S.open ? 'inline' : 'none';
    panel.querySelector('#d2t-dot').style.background = live ? '#7fd16b' : S.master ? '#d4a017' : '#666';
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'F8') { S.master = !S.master; save(); e.preventDefault(); e.stopPropagation(); }
    else if (e.key === 'F9') { S.open = !S.open; save(); e.preventDefault(); e.stopPropagation(); }
  }, true);

  // 除錯用：在 console 輸入 d2t 可看到目前狀態
  Object.defineProperty(window, 'd2t', { get: () => ({ state, settings: S, tainted, restricted: restricted() }) });
  log('已載入');
})();
