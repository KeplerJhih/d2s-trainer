# 遊戲內部結構筆記

逆向自 `diablo.game155.com/play/` 的打包程式（2026-12-12，前端版本 20261105.3 + game155 修改）。
檔名帶 hash，改版後會變；以下欄位名稱是執行時期的物件屬性，相對穩定。

## 技術棧

- PixiJS v8（WebGL / WebGPU），Vite 打包，介面是 DOM。
- 遊戲邏輯主要在 `/assets/itemArt-*-pvp-rules-v1.js`（約 1 MB）。
- game155 額外腳本：`/online-sync.js`（雲端存檔、聊天、拍賣）、`/pvp-client.js`、`/challenge-client.js`、`/d2-item-art.js`。
- 頁面沒有 CSP，`new Function` 可用。

## 遊戲狀態物件（`core.state`）

不是全域變數。遊戲每幀以它為 key 呼叫 `WeakMap.prototype.set`（例：`WS.set(state, state.time)`）。
判斷條件：有 `time`(number)、`player`(object)、`player.maxLife`。

已確認的欄位：

| 欄位 | 說明 |
|---|---|
| `player.life` / `player.maxLife` | 玩家血量 |
| `player.speed` | 移動速度；遊戲會用 `speed *= 比例` 調整 |
| `player.level` | 等級 |
| `held` | 技能陣列，每幀 `state.held = loadout.skills` 指派；元素 `{id, level, cooldown}` |
| `pickups` | 掉落物陣列；元素 `{kind: 'xp'|'gold'|'chest'|'scroll'|..., value, x, y, dead}` |
| `enemies` | 怪物陣列 |
| `boss` | 目前的 boss |
| `merc` | 傭兵（`merc.player` 也有 `life`/`resist`，**不是敵人**） |
| `missiles` / `projectiles` / `hostiles` | 投射物，內含 `follow` / `caster` / `owner` 參照 |
| `gold` | 本局金幣 |
| `gemCount` | 場上經驗寶石數；≥250 時會合併 |
| `save.challenge`, `_inChallengeSandbox` | 挑戰模式旗標 |

## 公式

- **技能冷卻**（`vOe`）：`o.cooldown -= dt`，`cooldown <= 0` 時施放，施放後設為
  `P4[id].cooldown(level) * castSpeedMult`。
- **對怪傷害**：`a = s * ... * t.resist * (t.damageTaken ?? 1) * (t.doom ?? 1)`；
  擊殺判定也乘 `t.doom`，所以放大 `doom` 不會產生「血量 ≤0 卻沒死」的怪。
- **撿金幣**：`state.gold += o.value * (player.goldGain + ...)`。
- **經驗**：撿到 `kind === 'xp'` 的掉落物時加 `value`。PvP 中另乘 `window.__D2_PVP.xpMult`。

## 傳送門

- 紅色傳送門是一個類別（打包後名稱會變），實例有 `x`、`y`、`pieces`、`entry: {called, stood}`、`inside`、`missed`，
  方法 `reached(state)`（玩家距離 < 22 + player.radius，或站在圖上）、`through(state, dt)`。
- 進入條件：在門上且 `player.stillFor > 0`，`entry.stood` 累積到 1。
- 小偷（金幣妖）逃跑路線也會建一個傳送門，存在小偷物件的 `portal` 欄位。
- HUD 的 `portalTo` 顯示傳送門目的地。
- 一般章節打完 boss 會倒數 5 秒（`Rue()`）自動進下一章。
- `sx(e) = !e.tristram && (!!e.terror || e.act === 最後一章 && !e.farm)` 成立時（恐懼層級、最後一章）**不倒數**，
  傳送門目的地是城鎮（`Rogue Encampment` … `Harrogath`），必須走進去。
- 傳送門建立時會把兩個動畫物件推進 `state.missiles`，`anim` 為 `state.art.missiles.redportal` / `redportal.glow`。
- 實機時章節傳送門**不在** `state` 第一層，確切位置未查明。

## 恐懼層級結算畫面

- 標題「恐懼第 N 階已完成」，顯示通關時間、下一個開放的階層、擊殺、金幣。
- 選項（canvas 繪製，不是 DOM）：下一階、重玩、恰西的商品、結束冒險。提示列寫 `Enter` 下一階，
  但實測真實的 Enter 也沒反應；**滑鼠點「下一階」有效**，會回營地並開啟傳送點選單。

## 地獄五章首次通關（開放恐懼階）

- 2026-12-13 實機（v0.10.0）：地獄第五章殺巴爾後**沒有傳送門**，直接進結算畫面，`state.time` 停住，autoNext 不會處理（它要先找到傳送門）。
- 畫面依序（全部畫在 canvas 上，沒有 DOM 按鈕；座標為 1080×795 視窗的比例）：
  1. 彈窗「恐懼階已開放」→ 按「確定」（約 50% / 58%）。
  2. 選單：恰西的商品（約 59%）、結束冒險（約 68%）。**畫面正中央是商店**，不能套用恐懼結算的「點中央」。
  3. 點「結束冒險」後換成：再玩一次（55%）、恰西的商品（64%）、俠盜營地（73%）；提示列 `Enter：再玩一次 · Esc：俠盜營地`。
  4. 點「俠盜營地」回營地，傳送點選單**不會**自動打開；點營地傳送點後打開選單，autoNext 的 findTierButton 自動選了「恐懼1」。
- 每個角色只會發生一次，目前沒有自動化。

## 營地傳送點選單（DOM）

- 按鈕文字：`普通:你的99級…`、`惡夢:…`、`地獄:…`、〔最新開放的階層〕、`重玩已完成的階:恐懼1-24`。
- 最新階層的名稱多半是 `恐懼N:詞綴…`，但特殊階層有自己的名字（恐懼 25 = `秘密乳牛關:特別強壯 · …`）。
- 清單中的空白欄位也是 `<button>`（無文字），點了會關閉選單。
- 上方有章節分頁按鈕 `第一章`…`第五章`（部分 disabled）。
- 另有隱藏的「🔥 極限從零挑戰」「從等級1重新開始」按鈕（game155 挑戰模式）。

## 營地傳送點觸發（`window.d2Game.camp.waypoint`）

- `d2Game.stateNow === 'camp'` 時存在；傳送點世界座標在 `d2Game.camp.view.waypoint`（例 `{x:2080, y:1792}`）。
- `camp.waypoint` 是 `{armed, called}` 的小類別：
  - `call()`：`armed = called = true`（玩家點了傳送點）。`cancel()`：`called = false`。
  - `step(角色, 傳送點)`：距離 `n`。armed 時，`n <= (called ? 2.5 : 1)` → 重設兩旗標並回傳 true（打開選單）；
    沒 armed 時，`n > 4` 才把 armed 設成 true。
  - 所以角色**出生在傳送點附近**時 armed 永遠是 false，直接瞬移上去不會開選單；先呼叫 `call()` 再瞬移才行。

## HUD

- 畫面下方中間那條金色進度條是 D2 的「耐力條」位置，這裡拿來顯示**本章進度**：
  寬度 = `1 - actProgress`，縮到底就出 boss（`nextBoss`）。HUD 資料由每幀的 view model 傳入，
  `actProgress` 的計算來源尚未找到（只在 HUD `update()` 被讀取）。

## 存檔

- `localStorage['d2-survivors/save/v1']`，JSON，含 `gold`、`stashTabs` 等。
- `seal` = HMAC-SHA256(key, JSON.stringify({...save, seal: undefined}))
  - 一般：`d2s/save-seal/1:Rakanishu-Bishibosh-Coldcrow-Griswold-Pindleskin`
  - 專家模式：`d2s/save-seal/hc/1:Blood-Raven-Treehead-Woodfist-Coldworm-Andariel`
- `online-sync.js` 會掛勾 `localStorage.setItem`，寫入後上傳 `/api/save`；同一帳號只允許一個分頁登入。

## API（game155）

`/api/save`、`/api/auth/login-or-register`、`/api/leaderboard`、`/api/report`、
`/api/market/*`、`/api/pvp/{status,claim-rewards,leaderboard}`、
`/api/challenge/{status,start,checkpoint,complete,abandon,claim-rewards}`。

## 升級畫面（DOM）

- 選項卡是 `<button>`，`textContent` 以 `1`／`2`／`3` 開頭、**後面直接接技能名稱沒有空白**（例：`1屍爆等級6至7…`）；可直接 `.click()`。
- 選項也可能是「+1 某類技能」這種加等卡。
- 下方 `重抽 (R)`、`跳過 (X)`、`排除 (B)` 按鈕；提示文字「按1–3或點擊來選擇」。
- game155 的「🤖 自動選技」按鈕有兩顆：升級畫面裡那顆是隱藏的，PvP 決鬥場 HUD 裡那顆才有作用。

## 全域旗標

- `window.__D2_PVP.active`：PvP 決鬥中。
- `window.__D2_CHALLENGE.active`：挑戰模式中。
- `globalThis.d2Game`：部分情況下存在（`save`、`_inChallengeSandbox`）。
