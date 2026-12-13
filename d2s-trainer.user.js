// ==UserScript==
// @name         D2 Survivors 修改器（僅限 PvE）
// @namespace    kepler.d2s.trainer
// @version      0.10.7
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
  // 版本號：熱更新時用來確認拿到的是新程式
  const VERSION = '0.10.7';
  const TAG = '[D2T]';
  const log = (...a) => console.log(TAG, ...a);
  // raw.githubusercontent.com 有約 5 分鐘 CDN 快取，加參數也沒用；改走 GitHub API 直接拿 main 的最新內容
  const RAW_URL = 'https://api.github.com/repos/KeplerJhih/d2s-trainer/contents/extension/trainer.js?ref=main';

  // =====================================================================
  // 熱更新架構
  // ---------------------------------------------------------------------
  // 所有「只能裝一次」的東西（WeakMap 掛勾、fetch/XHR 攔截、按鍵、每幀迴圈、
  // 被包裝的欄位）都只呼叫 core.h 裡的處理函式。熱更新時重新執行這支檔案，
  // 只會替換 core.h 和面板，遊戲狀態、設定、已包裝的欄位都保留，不用重新整理遊戲。
  // =====================================================================
  const core = window.__d2tCore || (window.__d2tCore = {
    state: null,         // 遊戲狀態物件
    tainted: false,      // 這一局有沒有用過修改
    wrapped: new WeakMap(), // obj -> Set(key)
    h: {},               // 目前版本的處理函式
    installed: false,
    version: null,
  });
  const isReload = core.installed;
  const h = core.h;

  // ---------------- 設定 ----------------
  const DEFAULTS = {
    master: true, god: false, noCd: false, cdMult: 1,
    dmgMult: 1, speedMult: 1, goldMult: 1, xpMult: 1, open: false, autoPick: false, pickKeys: '', vacuumLoot: false, vacuumMobs: false, mobRadius: 120, timeScale: 1, autoNext: false,
  };
  let S;
  try { S = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('d2t:settings') || '{}')); }
  catch { S = Object.assign({}, DEFAULTS); }
  core.S = S;
  const save = () => { try { localStorage.setItem('d2t:settings', JSON.stringify(S)); } catch {} };

  // PvP / 挑戰模式時全部停用
  const restricted = () => {
    try {
      const g = globalThis.d2Game, st = core.state;
      return !!(window.__D2_PVP?.active || window.__D2_CHALLENGE?.active ||
        g?.save?.challenge || g?._inChallengeSandbox || st?.save?.challenge || st?._inChallengeSandbox);
    } catch { return true; }
  };
  const on = () => S.master && !restricted();
  const mult = (m) => (on() ? m : 1);
  const anyActive = () => S.god || S.noCd || S.vacuumLoot || S.vacuumMobs || S.timeScale !== 1 || S.cdMult !== 1 || S.dmgMult !== 1 ||
    S.speedMult !== 1 || S.goldMult !== 1 || S.xpMult !== 1;

  // ---------------- 欄位包裝（取值／設值交給 core.h 的 kind 處理）----------------
  function wrap(obj, key, kind) {
    let ks = core.wrapped.get(obj);
    if (!ks) { ks = new Set(); core.wrapped.set(obj, ks); }
    if (ks.has(key)) return;
    const d = Object.getOwnPropertyDescriptor(obj, key);
    if (d && (!d.configurable || d.get)) return;
    const box = { raw: obj[key], obj };
    Object.defineProperty(obj, key, {
      configurable: true, enumerable: true,
      get: () => { const f = core.h[kind]; return f ? f.get(box) : box.raw; },
      set: (v) => { const f = core.h[kind]; if (f) f.set(box, v); else box.raw = v; },
    });
    ks.add(key);
  }
  const plain = { get: (b) => b.raw, set: (b, v) => { b.raw = v; } };

  // ---------------- 各功能的處理函式 ----------------
  // 無敵：開啟時忽略扣血
  h.life = {
    get: (b) => b.raw,
    set: (b, v) => {
      if (on() && S.god && typeof v === 'number' && v < b.raw) { core.tainted = true; return; }
      b.raw = v;
    },
  };
  // 移速：讀取時乘倍率，寫回時除回去，避免遊戲的 speed *= 比例 疊加出錯
  h.speed = { get: (b) => b.raw * mult(S.speedMult), set: (b, v) => { b.raw = v / mult(S.speedMult); } };
  // 技能冷卻：冷卻被設高（= 剛施放）時，只保留倍率比例
  h.cooldown = {
    get: (b) => b.raw,
    set: (b, v) => {
      if (on() && typeof v === 'number' && v > b.raw) {
        const m = S.noCd ? 0 : S.cdMult;
        if (m !== 1) { core.tainted = true; v = b.raw + (v - b.raw) * m; }
      }
      b.raw = v;
    },
  };
  // 對怪傷害：傷害公式和擊殺判定都會乘上 monster.doom（預設 1）
  // 只對 state.enemies / state.boss 裡的怪物生效（舊版曾誤包到傭兵，這裡一併排除）
  core.enemies = core.enemies || new WeakSet();
  h.doom = {
    get: (b) => (b.raw ?? 1) * (b.obj && core.enemies.has(b.obj) ? mult(S.dmgMult) : 1),
    set: plain.set,
  };
  // 金幣、經驗：掉落物 value
  h.goldValue = { get: (b) => (typeof b.raw === 'number' ? b.raw * mult(S.goldMult) : b.raw), set: plain.set };
  h.xpValue = { get: (b) => (typeof b.raw === 'number' ? b.raw * mult(S.xpMult) : b.raw), set: plain.set };
  // 技能陣列：遊戲每幀執行 state.held = loadout.skills
  h.held = {
    get: (b) => b.raw,
    set: (b, v) => { b.raw = v; if (Array.isArray(v)) for (const o of v) if (isSkill(o)) wrap(o, 'cooldown', 'cooldown'); },
  };

  function isSkill(o) { return !!o && typeof o === 'object' && 'id' in o && 'level' in o && 'cooldown' in o; }
  const isMonster = (o) => !!o && typeof o === 'object' && 'life' in o && 'resist' in o && o !== core.state?.player;
  const patchPickup = (o) => {
    if (!o || typeof o !== 'object' || !('value' in o)) return;
    if (o.kind === 'xp') wrap(o, 'value', 'xpValue');
    else if (o.kind === 'gold') wrap(o, 'value', 'goldValue');
  };

  // ---------------- 掃描 ----------------
  let reported = false;
  h.onState = () => { reported = false; nextArmedUntil = 0; autoNext.logged = false; };
  function scan() {
    const st = core.state;
    if (!st) return;
    const p = st.player;
    wrap(p, 'life', 'life');
    if ('speed' in p) wrap(p, 'speed', 'speed');
    wrap(st, 'held', 'held');
    if (Array.isArray(st.held)) for (const o of st.held) if (isSkill(o)) wrap(o, 'cooldown', 'cooldown');
    if (Array.isArray(st.pickups)) for (const o of st.pickups) patchPickup(o);

    // 怪物只從 state.enemies 和 state.boss 拿；不要深度走訪，
    // 否則會誤抓到傭兵（state.merc）、投射物的 owner/caster 等友方物件
    let nMon = 0;
    if (Array.isArray(st.enemies)) for (const m of st.enemies) if (isMonster(m)) { core.enemies.add(m); wrap(m, 'doom', 'doom'); nMon++; }
    if (isMonster(st.boss)) { core.enemies.add(st.boss); wrap(st.boss, 'doom', 'doom'); nMon++; }
    if (on()) vacuum(st);
    if (!reported && (nMon || st.held?.length)) {
      reported = true;
      log(`技能 ${Array.isArray(st.held) ? st.held.length : 0} 個、怪物 ${nMon} 隻、掉落物 ${st.pickups?.length ?? 0} 個已接管`);
    }
  }

  // 全圖吸物：把地上的掉落物（經驗、金幣、藥水、寶箱…）移到玩家腳下，讓遊戲照常撿起
  // 全圖打（吸怪）：把離玩家太遠的怪拉到玩家周圍一圈，範圍技能就能打到全場
  const mobAngle = new WeakMap();
  function vacuum(st) {
    const p = st.player;
    if (typeof p?.x !== 'number' || typeof p?.y !== 'number') return;
    if (S.vacuumLoot && Array.isArray(st.pickups)) {
      for (const o of st.pickups) {
        if (!o || o.dead || typeof o.x !== 'number') continue;
        o.x = p.x; o.y = p.y;
      }
    }
    if (S.vacuumMobs) {
      const R = S.mobRadius;
      const pull = (m) => {
        if (!m || m.dead || typeof m.x !== 'number' || typeof m.y !== 'number') return;
        const dx = m.x - p.x, dy = m.y - p.y;
        if (dx * dx + dy * dy <= R * R) return;
        let a = mobAngle.get(m);
        if (a === undefined) { a = Math.random() * Math.PI * 2; mobAngle.set(m, a); }
        const r = R * (0.5 + 0.5 * ((a * 1000) % 1)); // 分散在半徑內，不要全部疊在同一點
        m.x = p.x + Math.cos(a) * r; m.y = p.y + Math.sin(a) * r;
      };
      if (Array.isArray(st.enemies)) for (const m of st.enemies) pull(m);
      pull(st.boss);
    }
  }

  // 自動進入下一關：
  // 一般章節打完 boss 會倒數 5 秒自動換章；恐懼層級（terror）和最後一章打完後不倒數，
  // 只出現紅色傳送門（回城），要走進去並站著不動一下才會進入。這裡把玩家移到傳送門上。
  // 找傳送門的順序：上次找到的路徑 → 往下 3 層搜尋 portal 物件 → state.missiles 裡的 redportal 動畫。
  // 小偷（金幣妖）逃跑也會開紅色傳送門，場上有活著的小偷時不動作。
  const isPortal = (v) => !!v && typeof v === 'object' && typeof v.reached === 'function' &&
    !!v.entry && typeof v.x === 'number' && typeof v.y === 'number';
  const seenPortalKeys = new Set();
  let portalPath = null, lastDeep = 0;
  const getPath = (root, path) => path.reduce((o, k) => (o == null ? o : o[k]), root);
  function findPortal(st) {
    if (Array.isArray(st.enemies) && st.enemies.some((m) => m && m.thief && !m.dead)) return null;
    if (portalPath) { const v = getPath(st, portalPath); if (isPortal(v)) return v; }
    const now = performance.now();
    if (now - lastDeep > 1000 * (S.timeScale || 1)) {
      lastDeep = now;
      const seen = new WeakSet();
      let found = null;
      const walk = (v, depth, path) => {
        if (found || !v || typeof v !== 'object' || seen.has(v) || depth > 3) return;
        if (v instanceof Node || v === window || v === st.player || v === st.art) return;
        seen.add(v);
        if (depth > 0 && isPortal(v)) { found = { v, path }; return; }
        if ('course' in v && 'portal' in v) return; // 小偷的逃跑路線
        const keys = Array.isArray(v) ? v.map((_, i) => i) : Object.keys(v);
        if (keys.length > 2000) return;
        for (const k of keys) { let x; try { x = v[k]; } catch { continue; } walk(x, depth + 1, path.concat(k)); }
      };
      walk(st, 0, []);
      if (found) {
        const key = found.path.join('.');
        if (!seenPortalKeys.has(key)) { seenPortalKeys.add(key); log('發現傳送門 state.' + key, Math.round(found.v.x), Math.round(found.v.y)); }
        portalPath = found.path.every((k) => typeof k === 'string') ? found.path : null;
        return found.v;
      }
    }
    // 退路：傳送門的動畫會放進 state.missiles（anim 是 art.missiles.redportal）
    const art = st.art?.missiles?.redportal;
    if (art && Array.isArray(st.missiles)) {
      const m = st.missiles.find((x) => x && !x.dead && x.anim === art && typeof x.x === 'number');
      if (m) {
        if (!seenPortalKeys.has('missiles')) { seenPortalKeys.add('missiles'); log('發現傳送門（missiles.redportal）', Math.round(m.x), Math.round(m.y)); }
        return m;
      }
    }
    return null;
  }

  function findTierButton() {
    const all = [...document.querySelectorAll('button')].filter((b) => visible(b) && !b.disabled && !b.closest('#d2t-panel'));
    const named = all.find((b) => /^\s*恐懼\d+/.test(b.textContent || ''));
    if (named) return named;
    const replay = all.find((b) => /^\s*重玩已完成的階/.test(b.textContent || ''));
    if (!replay) return null;
    // 往上找到同時包含「普通」按鈕的清單容器
    let box = replay.parentElement;
    while (box && box !== document.body && ![...box.querySelectorAll('button')].some((b) => /^\s*普通/.test(b.textContent || ''))) box = box.parentElement;
    if (!box || box === document.body) return null;
    // 清單裡有空白欄位（也是 button，沒有文字），點到會直接關閉選單，要排除
    const cands = [...box.querySelectorAll('button')].filter((b) => all.includes(b) && b !== replay &&
      (b.textContent || '').trim().length > 0 && !/^\s*(普通|惡夢|地獄|重玩|第.章|關閉)/.test(b.textContent || ''));
    return cands[cands.length - 1] || null;
  }

  // 每一局的進度：看過活著的 boss、boss 死了（或消失）才算通關。
  // 恐懼層級一開局就可能有回城的傳送門，沒通關前不能走進去，否則會被送回村莊。
  const runInfo = new WeakMap();
  let lastNext = 0;
  function autoNext() {
    if (!S.autoNext || restricted()) return;
    const now = performance.now();
    if (now - lastNext < 200) return;
    lastNext = now;
    // 回到營地的傳送點選單：普通／惡夢／地獄／〔最新恐懼階層〕／重玩已完成的階。
    // 最新階層的名字不一定是「恐懼N」（例：恐懼 25 是「秘密乳牛關」），所以用位置判斷：
    // 跟「重玩已完成的階」同一個清單裡，排除普通／惡夢／地獄／重玩後剩下的那顆。
    const tier = findTierButton();
    if (tier) {
      const t = Date.now();
      if (t - (autoNext.tierAt || 0) > 1500) {
        autoNext.tierAt = t;
        log('自動選下一階 →', (tier.textContent || '').trim().slice(0, 12));
        tier.click();
      }
      return;
    }
    // 逾時重打的退路（逾時點擊後 90 秒內才啟動）：逾時畫面的選單位置不固定，點 61% 可能點到「恰西的商品」。
    // 1) 商店（DOM）開著 → 按關閉，遊戲會回營地。
    // 2) 在營地（d2Game.stateNow === 'camp'）→ 把角色放到營地傳送點，選單打開後由上面的 findTierButton 選最新階層。
    if (Date.now() - failAt < 90000) {
      const t = Date.now();
      const close = [...document.querySelectorAll('button.store-button.panel-close')].find(visible);
      if (close) {
        if (t - (autoNext.storeAt || 0) > 1500) { autoNext.storeAt = t; log('逾時退路：關閉恰西的商品'); close.click(); }
        return;
      }
      // 營地：window.d2Game.camp 存在，傳送點世界座標在 camp.view.waypoint；營地的角色就是 core.state.player。
      // 點螢幕座標不可靠（角色位置會變，點了只會往那方向走），改成直接把角色放到傳送點上，遊戲會打開傳送點選單。
      // camp.waypoint.step() 只有 armed 時才會開選單，而 armed 要角色先離開傳送點 4 格以上才會變 true；
      // 回營地時若出生在傳送點附近就永遠不會 armed，所以先呼叫 call()（等同點了傳送點）把 armed/called 設好。
      const g = window.d2Game, wp = g?.camp?.view?.waypoint, p = core.state?.player;
      if (g?.stateNow === 'camp' && wp && p) {
        const cw = g.camp.waypoint;
        if (cw && !cw.armed && typeof cw.call === 'function') cw.call();
        p.x = wp.x; p.y = wp.y;
        if (t - (autoNext.wpAt || 0) > 3000) { autoNext.wpAt = t; log('逾時退路：把角色移到營地傳送點'); }
        return;
      }
    }
    const st = core.state;
    if (!st?.player || typeof st.player.x !== 'number' || st.player.dead) return;
    let info = runInfo.get(st);
    if (!info) { info = { sawBoss: false, cleared: false, lastTime: st.time, frozenSince: 0 }; runInfo.set(st, info); }
    const b = st.boss;
    if (b && !b.dead && (b.life ?? 1) > 0) info.sawBoss = true;
    if (info.sawBoss && !info.cleared && (!b || b.dead || (b.life ?? 1) <= 0)) { info.cleared = true; log('偵測到 boss 已擊殺，準備進傳送門'); }

    // 恐懼層級限時 10 分鐘（state.time - state.killsFrom 到 600 秒），沒打倒首領會跳「時間到了」結算畫面（canvas），
    // 選單：恐懼N-1（重打上一階）／恰西的商品／俠盜營地；第一項在畫面約 61% 高（正中央只是統計文字，點了沒反應）。
    // 判斷：恐懼層級、已滿 600 秒、遊戲時間停住超過 2 秒 → 每 1.5 秒點一次第一項，直到新的一局開始。
    // 不能用 !info.cleared 排除：波次模式中途的小頭目（例：The Smith）死掉也會讓 cleared 變 true；改成只排除已進傳送門。
    // 只有時間真的停住才攔截：boss 剛好在 9:59 打死時 state.time 會繼續走（超過 600），這時要照常走去傳送門。
    if (st.terror && !info.entered && st.time - (st.killsFrom ?? st.time) >= 600) {
      const now2 = Date.now();
      if (st.time !== info.lastTime) { info.lastTime = st.time; info.frozenSince = now2; }
      else if (now2 - info.frozenSince > 2000) {
        if (now2 - lastEnter > 1500) {
          lastEnter = now2; failAt = now2;
          clickAt(innerWidth / 2, innerHeight * 0.61);
          info.failClicks = (info.failClicks || 0) + 1;
          if (info.failClicks === 1 || info.failClicks % 5 === 0) log(`恐懼層級逾時：點「重打上一階」（第 ${info.failClicks} 次）`);
        }
        return;
      }
    }

    if (!info.cleared) return;
    const t = Date.now();
    const pt = findPortal(st);
    // 已進門的判斷：portal.entry.called，或玩家在門上連續待超過 1.2 秒（遊戲站 1 秒就會進門）。
    // （v0.9.2 用「遊戲時間停住」判斷結算畫面，但結算畫面時 state.time 仍在走，所以不可靠。）
    if (pt && !info.entered) {
      const onIt = Math.hypot(st.player.x - pt.x, st.player.y - pt.y) < 30;
      if (pt.entry?.called) info.entered = true;
      else if (onIt) { info.onSince = info.onSince || t; if (t - info.onSince > 1200) info.entered = true; }
      else info.onSince = 0;
      if (info.entered) { info.enteredAt = t; nextArmedUntil = t + 30000; log('已進傳送門，準備點「下一階」'); }
    }
    if (pt && !info.entered) { st.player.x = pt.x; st.player.y = pt.y; return; }
    // 結算畫面（「恐懼第 N 階已完成」）畫在 canvas 上，沒有 DOM 按鈕。
    // 實測 Enter（連真實按鍵）都沒反應，滑鼠點「下一階」才有效；「下一階」是選單第一項，位置在畫面正中央。
    // 進門 1.5 秒後開始，每 1 秒點一次畫面中央，直到新的一局開始（抓到新狀態）或 30 秒逾時。
    if (info.entered && t < nextArmedUntil && t - (info.enteredAt || t) > 1500 && t - lastEnter > 1000) {
      lastEnter = t;
      // 重玩已完成的階（state.terror.replay）時選單是：重玩恐懼N（約 56%）／恐懼N+1（約 65%）／恰西／結束冒險，
      // 正中央點不到東西，改點 65% 的「恐懼N+1」。
      clickAt(innerWidth / 2, st.terror?.replay ? innerHeight * 0.65 : innerHeight / 2);
      info.clickCount = (info.clickCount || 0) + 1;
      if (info.clickCount === 1 || info.clickCount % 5 === 0) log(`自動下一階：點擊畫面中央（第 ${info.clickCount} 次）`);
    }
  }
  let nextArmedUntil = 0, lastEnter = 0, failAt = 0;
  // 在畫面座標 (x, y) 模擬一次滑鼠點擊（pointer + mouse + click 都送，給 PixiJS 或 DOM 處理）
  function clickAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || el.closest('#d2t-panel') || el.closest('input,textarea,[contenteditable]')) return;
    const base = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, view: window };
    const p = { ...base, pointerId: 1, pointerType: 'mouse', isPrimary: true };
    el.dispatchEvent(new PointerEvent('pointerdown', { ...p, buttons: 1 }));
    el.dispatchEvent(new MouseEvent('mousedown', { ...base, buttons: 1 }));
    el.dispatchEvent(new PointerEvent('pointerup', { ...p, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('mouseup', { ...base, buttons: 0 }));
    el.dispatchEvent(new MouseEvent('click', { ...base, buttons: 0 }));
  }

  // 自動選技能：升級畫面出現時，自己點選項卡。
  // （game155 內建的「🤖 自動選技」只在 PvP 決鬥場作用，PvE 升級畫面裡那顆是隱藏且無效的，所以不用它。）
  // 規則：依「優先關鍵字」順序找第一張包含關鍵字的卡；都沒有就選第 1 張。
  let lastPick = 0;
  const visible = (el) => !!el && el.offsetParent !== null && getComputedStyle(el).visibility !== 'hidden';
  function autoPick() {
    if (!S.autoPick || restricted()) return;
    const now = performance.now();
    if (now - lastPick < 400) return;
    // 卡片的 textContent 是「1屍爆等級6至7…」，數字和名稱之間沒有空白，所以不能要求空白；
    // 另外要求畫面上有可見的「重抽」按鈕，確定是在升級畫面
    const btns = [...document.querySelectorAll('button')].filter((b) => visible(b) && !b.closest('#d2t-panel'));
    if (!btns.some((b) => (b.textContent || '').includes('重抽'))) return;
    const cards = btns.filter((b) => /^\s*[1-3](?![\d/])/.test(b.textContent || ''));
    if (!cards.length) return;
    lastPick = now;
    const keys = String(S.pickKeys || '').split(/[,，、\s]+/).map((k) => k.trim()).filter(Boolean);
    let pick = null;
    for (const k of keys) { pick = cards.find((c) => c.textContent.includes(k)); if (pick) break; }
    pick = pick || cards[0];
    const label = (pick.textContent || '').replace(/\s+/g, ' ').slice(0, 30);
    if (label !== autoPick.last) { autoPick.last = label; log('自動選技能 →', label); }
    pick.click();
  }

  h.tick = () => {
    try { autoPick(); } catch (e) { log('autoPick error', e); }
    try { autoNext(); } catch (e) { log('autoNext error', e); }
    try { scan(); if (on() && anyActive()) core.tainted = true; } catch (e) { log('scan error', e); }
    try { render(); } catch {}
  };

  // ---------------- 天梯攔截 ----------------
  // ---------------- 遊戲速度 ----------------
  // 遊戲（PixiJS ticker）用 performance.now() 和 requestAnimationFrame 的時間戳算每幀經過時間。
  // 把兩者換成「虛擬時鐘」：真實時間每過 1ms，虛擬時間走 timeScale ms，整個遊戲（關卡計時、生怪、
  // 移動、技能）就一起變快。PvP／挑戰模式強制 1 倍。
  // v0.10：改由「子步排程器」加速（見檔案最後的 core.sched）。舊版（v0.7～0.9）已安裝的時間掛勾會呼叫
  // h.timeScale，這裡固定回傳 1，讓舊掛勾變成直通，避免和新排程器重複加速。
  h.timeScale = () => 1;
  h.speedK = () => (on() ? S.timeScale : 1);

  // ---------------- 金幣修改 ----------------
  // 本局金幣：state.gold（打怪撿到的錢，結算時才會進存檔）
  // 存檔金幣：localStorage 的 d2-survivors/save/v1，附 HMAC-SHA256 簽章（seal），金鑰寫在遊戲前端
  const SAVE_KEY = 'd2-survivors/save/v1';
  const SEAL_KEYS = {
    sc: 'd2s/save-seal/1:Rakanishu-Bishibosh-Coldcrow-Griswold-Pindleskin',
    hc: 'd2s/save-seal/hc/1:Blood-Raven-Treehead-Woodfist-Coldworm-Andariel',
  };
  async function sealSave(obj) {
    const msg = JSON.stringify({ ...obj, seal: undefined });
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey('raw', enc.encode(obj.mode === 'hc' ? SEAL_KEYS.hc : SEAL_KEYS.sc),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)))]
      .map((x) => x.toString(16).padStart(2, '0')).join('');
    return msg === '{}' ? `{"seal":"${sig}"}` : `${msg.slice(0, -1)},"seal":"${sig}"}`;
  }
  const readSave = () => { try { return JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch { return null; } };
  const goldInput = () => {
    const v = Math.floor(Number(String(document.getElementById('d2t-gold')?.value || '').replace(/[,\s]/g, '')));
    return Number.isFinite(v) && v >= 0 && v <= 2e9 ? v : null;
  };
  h.setRunGold = () => {
    const v = goldInput();
    if (v === null) return flash('請輸入 0～2,000,000,000 的數字');
    if (restricted()) return flash('PvP／挑戰模式中不能改');
    if (!core.state || typeof core.state.gold !== 'number') return flash('要在局內才能改本局金幣');
    core.state.gold = v; core.tainted = true;
    flash(`本局金幣 → ${v.toLocaleString()}`);
  };
  h.setSaveGold = async () => {
    const v = goldInput();
    if (v === null) return flash('請輸入 0～2,000,000,000 的數字');
    if (restricted()) return flash('PvP／挑戰模式中不能改');
    const sv = readSave();
    if (!sv || typeof sv.gold !== 'number') return flash('讀不到存檔');
    const before = sv.gold;
    sv.gold = v;
    // 遊戲記憶體裡的存檔也一起改，避免下次自動存檔把舊值蓋回去
    try { const g = globalThis.d2Game?.save; if (g && typeof g.gold === 'number') g.gold = v; } catch {}
    try {
      localStorage.setItem(SAVE_KEY, await sealSave(sv)); // online-sync 會攔這個寫入並上傳雲端
    } catch (e) { log('寫入存檔失敗', e); return flash('寫入失敗，請看 console'); }
    log(`存檔金幣 ${before} → ${v}`);
    flash(`存檔金幣 ${before.toLocaleString()} → ${v.toLocaleString()}`);
    // 3 秒後確認沒被遊戲蓋回去
    setTimeout(() => {
      const now = readSave()?.gold;
      if (now !== v) flash(`⚠ 存檔金幣被遊戲改回 ${now}，請回到營地或主選單再改一次`);
    }, 3000);
  };

  h.blockLb = (url, method) => core.tainted && /\/api\/leaderboard/.test(String(url)) &&
    String(method || 'GET').toUpperCase() !== 'GET';

  // ---------------- 按鍵 ----------------
  h.key = (e) => {
    // 在面板輸入框打字時，不讓遊戲收到按鍵（避免打「1」被當成選第 1 張卡）
    if (e.target?.closest?.('#d2t-panel') && e.target.tagName === 'INPUT' && (e.target.type === 'text' || e.target.type === 'number')) {
      e.stopImmediatePropagation(); return;
    }
    if (e.key === 'F8') { S.master = !S.master; save(); e.preventDefault(); e.stopPropagation(); }
    else if (e.key === 'F9') { S.open = !S.open; save(); e.preventDefault(); e.stopPropagation(); }
  };

  // ---------------- 熱更新 ----------------
  // 來源：擴充功能本機檔（git pull 後的版本）→ 失敗就改抓 GitHub
  // 「↻ 熱更新」同時抓本機和 GitHub，載入版本號比較新的那份（避免本機沒 git pull 時被降版）
  const verOf = (code) => (code.match(/const VERSION = '([^']+)'/) || [])[1] || '0';
  const newer = (a, b) => {
    const x = a.split('.').map(Number), y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  };
  async function getCode(u) {
    const isApi = u.startsWith('https://api.github.com/');
    const r = await fetch(isApi ? u : u + (u.includes('?') ? '&' : '?') + 't=' + Date.now(),
      isApi ? { cache: 'no-store', headers: { Accept: 'application/vnd.github.raw' } } : { cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.text();
  }
  async function hotReload(source) {
    const local = document.documentElement.dataset.d2tSrc; // 由擴充功能的 bridge.js 寫入
    const srcs = source === 'github' ? [['GitHub', RAW_URL]] : [['本機', local], ['GitHub', RAW_URL]].filter((x) => x[1]);
    const got = [];
    await Promise.all(srcs.map(async ([name, u]) => {
      try { const code = await getCode(u); got.push({ name, code, ver: verOf(code) }); }
      catch (e) { log('熱更新來源失敗', name, e); }
    }));
    if (!got.length) { flash('熱更新失敗，請看 console'); return; }
    const best = got.reduce((a, b) => (newer(b.ver, a.ver) ? b : a));
    const before = core.version;
    try { new Function(best.code)(); }
    catch (e) { log('熱更新執行失敗', e); flash('熱更新失敗，請看 console'); return; }
    const note = got.length > 1 ? `（${got.map((g) => g.name + ' v' + g.ver).join('、')}，用 ${best.name}）` : `（${best.name}）`;
    flash(`已熱更新：v${before} → v${core.version}${note}`);
  }
  function flash(msg) {
    log(msg);
    const el = document.getElementById('d2t-msg');
    if (el) { el.textContent = msg; clearTimeout(flash.t); flash.t = setTimeout(() => { el.textContent = ''; }, 5000); }
  }

  // ---------------- 面板 ----------------
  const sliders = [
    ['cdMult', '冷卻倍率', 0, 1, 0.05],
    ['dmgMult', '傷害倍率', 0.5, 100, 0.5],
    ['speedMult', '移速倍率', 0.5, 5, 0.1],
    ['goldMult', '金幣倍率', 1, 100, 1],
    ['xpMult', '經驗倍率', 1, 100, 1],
    ['mobRadius', '吸怪半徑', 40, 400, 10],
    ['timeScale', '遊戲速度', 1, 20, 0.5],
  ];
  let panel = null;
  function build() {
    document.getElementById('d2t-panel')?.remove(); // 熱更新時移除舊面板
    panel = document.createElement('div');
    panel.id = 'd2t-panel';
    panel.style.cssText = 'position:fixed;top:8px;right:8px;z-index:2147483647;' +
      'background:rgba(15,10,5,.92);border:1px solid #8a6d3b;border-radius:6px;color:#e8d9b0;' +
      'font:12px/1.5 system-ui,sans-serif;user-select:none';
    const btn = 'flex:1;background:#2a2014;color:#e8d9b0;border:1px solid #8a6d3b;border-radius:4px;padding:2px 4px;cursor:pointer';
    panel.innerHTML = `
      <div id="d2t-head" title="點一下展開／收合（F9）" style="display:flex;gap:8px;justify-content:space-between;align-items:center;padding:5px 10px;cursor:pointer">
        <span><span id="d2t-dot" style="display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px"></span><b style="color:#d4a017">修改器</b></span>
        <span id="d2t-status"></span><span id="d2t-arrow"></span></div>
      <div id="d2t-main" style="width:230px;padding:0 10px 10px">
        <label style="display:flex;gap:6px;font-weight:bold"><input type="checkbox" data-k="master">全局開關（F8）</label>
        <div id="d2t-body">
          <label style="display:flex;gap:6px"><input type="checkbox" data-k="god">無敵</label>
          <label style="display:flex;gap:6px"><input type="checkbox" data-k="noCd">技能無冷卻</label>
          <label style="display:flex;gap:6px" title="升級時自動點選項卡"><input type="checkbox" data-k="autoPick">自動選技能</label>
          <input type="text" data-k="pickKeys" placeholder="優先關鍵字，用逗號分隔（例：冰封球,冰霜新星）" style="width:100%;box-sizing:border-box;background:#1a140c;color:#e8d9b0;border:1px solid #8a6d3b;border-radius:4px;padding:2px 4px;margin:2px 0 4px">
          <label style="display:flex;gap:6px" title="恐懼層級、最後一章打完 boss 不會倒數：自動走進紅色傳送門（站著不動才會進入），結算畫面自動按「下一階」，回營地的傳送點選單自動選最新的恐懼階層"><input type="checkbox" data-k="autoNext">自動進傳送門＋下一階</label>
          <label style="display:flex;gap:6px" title="地上的經驗、金幣、物品全部吸到腳下"><input type="checkbox" data-k="vacuumLoot">全圖吸物</label>
          <label style="display:flex;gap:6px" title="把遠處的怪拉到身邊，範圍技能打全場"><input type="checkbox" data-k="vacuumMobs">全圖打（吸怪）</label>
          ${sliders.map(([k, n, a, b, s]) => `
            <div style="margin-top:4px">${n} <span data-v="${k}"></span>
            <input type="range" data-k="${k}" min="${a}" max="${b}" step="${s}" style="width:100%"></div>`).join('')}
          <button id="d2t-reset" style="${btn};margin-top:6px;width:100%">倍率全部重設</button>
          <div style="margin-top:8px;border-top:1px solid #4a3a20;padding-top:6px">
            <div>金幣　本局 <b id="d2t-run-gold">-</b>　存檔 <b id="d2t-save-gold">-</b></div>
            <input id="d2t-gold" type="number" min="0" step="1" placeholder="輸入金額" style="width:100%;box-sizing:border-box;background:#1a140c;color:#e8d9b0;border:1px solid #8a6d3b;border-radius:4px;padding:2px 4px;margin:3px 0">
            <div style="display:flex;gap:4px">
              <button id="d2t-gold-run" style="${btn}" title="改這一局撿到的金幣（局內才能用）">設為本局金幣</button>
              <button id="d2t-gold-save" style="${btn}" title="改存檔（營地）金幣，會同步雲端；建議在營地或主選單時改">設為存檔金幣</button>
            </div>
          </div>
        </div>
        <div style="display:flex;gap:4px;margin-top:6px">
          <button id="d2t-hot" style="${btn}" title="重新載入修改器程式，不用重新整理遊戲（先抓本機，失敗改抓 GitHub）">↻ 熱更新</button>
          <button id="d2t-hot-gh" style="${btn}" title="直接從 GitHub main 抓最新版">↻ GitHub</button>
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:4px;color:#9c8a66">
          <span>v${VERSION}</span><span id="d2t-msg" style="color:#d4a017"></span></div>
      </div>`;
    panel.querySelector('#d2t-head').onclick = (e) => { e.stopPropagation(); S.open = !S.open; save(); };
    panel.querySelector('#d2t-reset').onclick = () => { for (const [k] of sliders) S[k] = DEFAULTS[k]; save(); };
    panel.querySelector('#d2t-gold-run').onclick = () => core.h.setRunGold?.();
    panel.querySelector('#d2t-gold-save').onclick = () => core.h.setSaveGold?.();
    panel.querySelector('#d2t-hot').onclick = () => hotReload('auto');
    panel.querySelector('#d2t-hot-gh').onclick = () => hotReload('github');
    panel.addEventListener('input', (e) => {
      const k = e.target.dataset?.k; if (!k) return;
      S[k] = e.target.type === 'checkbox' ? e.target.checked : e.target.type === 'text' ? e.target.value : parseFloat(e.target.value);
      save();
    });
    // 點面板時不要讓遊戲收到滑鼠／鍵盤事件
    for (const ev of ['keydown', 'keyup', 'keypress', 'mousedown', 'pointerdown', 'click', 'wheel'])
      panel.addEventListener(ev, (e) => e.stopPropagation());
    document.documentElement.appendChild(panel);
  }
  function render() {
    if (!panel || !panel.isConnected) { if (document.body) build(); else return; }
    const st = core.state;
    panel.querySelector('#d2t-main').style.display = S.open ? 'block' : 'none';
    panel.querySelector('#d2t-arrow').textContent = S.open ? '▲' : '▼';
    for (const el of panel.querySelectorAll('[data-k]')) {
      if (document.activeElement === el) continue;
      const k = el.dataset.k;
      if (el.type === 'checkbox') el.checked = !!S[k]; else el.value = S[k];
    }
    for (const el of panel.querySelectorAll('[data-v]')) el.textContent = el.dataset.v === 'mobRadius' ? `${S.mobRadius}` : `×${S[el.dataset.v]}`;
    panel.querySelector('#d2t-body').style.opacity = S.master ? '1' : '.4';
    const live = st && !restricted() && S.master;
    const stEl = panel.querySelector('#d2t-status');
    stEl.textContent = !st ? '等待開局' : restricted() ? 'PvP/挑戰：已停用' : S.master ? (core.tainted ? '作用中·不上榜' : '作用中') : '已關閉';
    stEl.style.color = live ? '#7fd16b' : '#9c8a66';
    stEl.style.display = S.open ? 'inline' : 'none';
    if (S.open) {
      const rg = st && typeof st.gold === 'number' ? Math.floor(st.gold).toLocaleString() : '-';
      const t = performance.now();
      if (!render.sgAt || t - render.sgAt > 1000) { render.sgAt = t; render.sg = readSave()?.gold; }
      const sg = render.sg;
      panel.querySelector('#d2t-run-gold').textContent = rg;
      panel.querySelector('#d2t-save-gold').textContent = typeof sg === 'number' ? sg.toLocaleString() : '-';
    }
    panel.querySelector('#d2t-dot').style.background = live ? '#7fd16b' : S.master ? '#d4a017' : '#666';
  }

  // =====================================================================
  // 只裝一次的掛勾（之後的熱更新只換 core.h）
  // =====================================================================
  if (!core.installed) {
    core.installed = true;

    // 遊戲每幀都用狀態物件當 WeakMap 的 key，從這裡撈出來
    const origSet = WeakMap.prototype.set;
    WeakMap.prototype.set = function (k, v) {
      if (k && k !== core.state && typeof k === 'object' && typeof k.time === 'number' &&
          k.player && typeof k.player === 'object' && 'maxLife' in k.player) {
        core.state = k;
        core.tainted = false;
        log('抓到遊戲狀態 keys: ' + Object.keys(k).join(','));
        log('玩家欄位 keys: ' + Object.keys(k.player).join(','));
        try { core.h.onState?.(); } catch {}
      }
      return origSet.call(this, k, v);
    };

    // 作弊局不上傳天梯
    const origFetch = window.fetch;
    window.fetch = function (input, init) {
      const url = typeof input === 'string' ? input : input?.url;
      const method = init?.method || input?.method;
      if (core.h.blockLb?.(url, method)) {
        log('已攔下本局天梯上傳');
        return Promise.resolve(new Response('{"ok":true}', { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return origFetch.apply(this, arguments);
    };
    const xo = XMLHttpRequest.prototype.open, xs = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (m, u) { this.__d2t = [m, u]; return xo.apply(this, arguments); };
    XMLHttpRequest.prototype.send = function () {
      if (this.__d2t && core.h.blockLb?.(this.__d2t[1], this.__d2t[0])) { log('已攔下本局天梯上傳（XHR）'); return; }
      return xs.apply(this, arguments);
    };

    window.addEventListener('keydown', (e) => core.h.key?.(e), true);

    const loop = () => { try { core.h.tick?.(); } catch {} requestAnimationFrame(loop); };
    requestAnimationFrame(loop);

    // 除錯用：console 輸入 d2t 看目前狀態
    Object.defineProperty(window, 'd2t', {
      configurable: true,
      get: () => ({ version: core.version, state: core.state, settings: core.S, tainted: core.tainted, restricted: restricted() }),
    });
  }

  // ---------------- 遊戲速度：子步排程器 ----------------
  // 舊做法只把時鐘調快，但 PixiJS ticker 一幀最多算 100ms，60 FPS 時大約 6 倍就到頂。
  // 新做法接管 requestAnimationFrame：每個真實畫面把「真實經過時間 × 倍率」切成多個 ≤40ms 的子步，
  // 每個子步都呼叫一次遊戲的畫面回呼，等於一幀跑好幾次遊戲邏輯，倍率就能超過 6 倍。
  // performance.now() 在子步中回傳該子步的虛擬時間，平常回傳「上一幀虛擬時間 + 之後經過的真實時間 × 倍率」。
  if (!core.sched) {
    const realNow = performance.now.bind(performance);   // 可能是舊版的直通掛勾，倍率固定 1
    const realRaf = window.requestAnimationFrame.bind(window);
    const sc = core.sched = { baseReal: realNow(), baseVirt: realNow(), k: 1, override: null, pending: [], scheduled: false, id: 0 };
    const kNow = () => { try { return Math.max(0.1, Number(core.h.speedK?.()) || 1); } catch { return 1; } };
    const free = () => sc.baseVirt + Math.min(realNow() - sc.baseReal, 250) * sc.k;
    const rebase = () => { const v = free(); sc.baseVirt = v; sc.baseReal = realNow(); return v; };
    performance.now = () => {
      if (sc.override !== null) return sc.override;
      const k = kNow();
      if (k !== sc.k) { rebase(); sc.k = k; }
      return free();
    };
    const frame = () => {
      sc.scheduled = false;
      const k = kNow();
      if (k !== sc.k) { rebase(); sc.k = k; }
      const start = sc.baseVirt, target = free();
      const n = Math.max(1, Math.min(12, Math.ceil((target - start) / 40)));
      for (let i = 1; i <= n && sc.pending.length; i++) {
        const t = start + ((target - start) * i) / n;
        const list = sc.pending; sc.pending = [];
        sc.override = t;
        for (const it of list) { if (!it.cancelled) { try { it.cb(t); } catch (e) { console.error(e); } } }
        sc.override = null;
      }
      sc.baseVirt = target; sc.baseReal = realNow();
      if (sc.pending.length && !sc.scheduled) { sc.scheduled = true; realRaf(frame); }
    };
    window.requestAnimationFrame = (cb) => {
      const it = { id: ++sc.id, cb, cancelled: false };
      sc.pending.push(it);
      if (!sc.scheduled) { sc.scheduled = true; realRaf(frame); }
      return it.id;
    };
    const realCancel = window.cancelAnimationFrame.bind(window);
    window.cancelAnimationFrame = (id) => {
      const it = sc.pending.find((x) => x.id === id);
      if (it) it.cancelled = true; else realCancel(id);
    };
  }

  core.version = VERSION;
  if (isReload) { panel = null; build(); }
  log(isReload ? `已熱更新到 v${VERSION}` : `已載入 v${VERSION}`);
})();
