# AGENTS.md

給在這個 repo 工作的 AI agent（Claude、Codex 等）看的說明。**開始改任何東西之前，先讀完這份和 `docs/CHANGELOG.md`。**

## 專案是什麼

D2 Survivors（`diablo.game155.com/play/`，PixiJS v8 + Vite 打包的網頁遊戲）的 PvE 修改器。
有兩種發佈形式，共用同一份程式：

| 形式 | 檔案 | 怎麼更新 |
|---|---|---|
| Chrome 擴充功能（MV3，未封裝載入） | `extension/` | `git pull` 後在遊戲面板按「↻ 熱更新」 |
| Tampermonkey userscript | `d2s-trainer.user.js` | `@updateURL` 自動更新，或面板「↻ GitHub」 |

## 檔案

```
extension/trainer.js      ← 唯一的程式本體，所有功能都改這裡
extension/bridge.js       隔離環境腳本，把本機 trainer.js 網址寫到 <html data-d2t-src>
extension/manifest.json   MV3 設定；版本號要跟 trainer.js 的 VERSION 一致
d2s-trainer.user.js       產生物，不要手改（tools/build-userscript.sh 產生）
tools/build-userscript.sh 由 trainer.js + userscript-header.txt 產生 userscript
tools/userscript-header.txt  userscript 的 ==UserScript== 標頭
docs/CHANGELOG.md         更新日誌（每次改動都要寫）
docs/GAME-INTERNALS.md    已知的遊戲內部結構（欄位、公式、API）
update.sh / update.bat    給使用者 git pull 用
```

## 每次改動的固定流程

1. 只改 `extension/trainer.js`（需要時才動 `manifest.json` / `bridge.js`）。
2. 版本號 +1：`trainer.js` 的 `VERSION` 和 `manifest.json` 的 `version` **兩個都要改，且一致**。
   - 修 bug → patch（0.5.0 → 0.5.1）；加功能 → minor（0.5.x → 0.6.0）。
3. 執行 `./tools/build-userscript.sh` 重新產生 `d2s-trainer.user.js`。
4. `node --check extension/trainer.js` 確認語法。
5. 在 `docs/CHANGELOG.md` 最上面加一筆：版本、日期、改了什麼、為什麼、已知問題。
   遊戲內部有新發現（欄位名稱、公式、API）就同步寫進 `docs/GAME-INTERNALS.md`。
6. commit 訊息第一行寫 `vX.Y.Z: 摘要`，再 push 到 `main`。
7. 若改了 `manifest.json` 或 `bridge.js`，在 CHANGELOG 標註「需要到 chrome://extensions 重新載入」，熱更新不夠。

## 架構重點（改 trainer.js 前必讀）

- **熱更新**：只能裝一次的東西（`WeakMap.prototype.set` 掛勾、`fetch`/XHR 攔截、keydown、rAF 迴圈、
  被 `wrap()` 包住的欄位）都放在 `window.__d2tCore`，並只呼叫 `core.h.*`。
  熱更新會重新執行整份檔案，只替換 `core.h` 和面板。
  - 新增功能時，把邏輯寫成 `h.xxx` 處理函式；**不要**在 `if (!core.installed)` 區塊外重複掛全域勾子。
  - `wrap(obj, key, kind)` 的 getter/setter 會即時查 `core.h[kind]`，所以改 `h[kind]` 就能改行為。
- **遊戲速度**（v0.10+）：`core.sched` 接管 `requestAnimationFrame` 並把每幀切成多個子步，`performance.now` 回傳虛擬時間；
  倍率來自 `h.speedK`。v0.7～0.9 的舊掛勾（`core.timeInstalled`）若還在，`h.timeScale` 必須維持回傳 1。
  修改器自己的節流計時也會跟著變快，而且 `h.tick` 在高倍率下一幀會被呼叫多次，寫新的節流時要記得。
- **取得遊戲狀態**：遊戲每幀用狀態物件當 `WeakMap` key，掛勾 `WeakMap.prototype.set` 撈出來（`core.state`）。
- **熱更新來源**：本機（`data-d2t-src`）→ GitHub API（`api.github.com/.../contents/...?ref=main`）。
  不要改用 raw.githubusercontent.com，它有約 5 分鐘 CDN 快取。GitHub API 也有約 60 秒快取，push 後等一分鐘再熱更新。

## 不能拿掉的安全閥

這些是專案的前提，任何改動都要保留：

- `restricted()`：PvP（`window.__D2_PVP.active`）、挑戰模式（`window.__D2_CHALLENGE.active`、
  `save.challenge`、`_inChallengeSandbox`）時所有修改功能停用。新功能一律透過 `on()` / `mult()` 判斷。
- `core.tainted` + `h.blockLb`：用過修改的那局，不上傳 `/api/leaderboard`。新功能要算進 `anyActive()`。
- 只對 `state.enemies` / `state.boss` 套用對怪效果；**不要**深度走訪狀態物件找怪，會誤抓傭兵（`state.merc`）。

## 測試

這個環境沒辦法直接在使用者的遊戲分頁執行 JS。可行的方式：

- 在同網域的其他頁（例如 `/faq/`）用 `new Function(code)()` 載入，手動建一個假的 state
  （`{time, player:{life,maxLife,x,y,speed}, held:[...], pickups:[...], enemies:[...]}`），
  呼叫 `new WeakMap().set(state, 1)` 讓它被抓到，再呼叫 `window.__d2tCore.h.tick()` 驗證。
- 實機驗證靠使用者分頁的 console：所有 log 以 `[D2T]` 開頭。
