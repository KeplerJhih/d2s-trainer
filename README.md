# d2s-trainer

D2 Survivors（diablo.game155.com 版）的 Tampermonkey 修改器腳本，**只在 PvE 單人局生效**。

> 狀態：v0.2，尚未在遊戲內完整驗證。經驗倍率與怪物陣列的偵測可能需要調整。

## 功能

- **全局開關**（F8）：關閉時所有數值回到原本，等同沒裝。
- **無敵**：擋住玩家生命值被扣。
- **技能冷卻**：「無冷卻」或 0～1 冷卻倍率。設 0 時每幀施放，覺得卡就調高。
- **倍率**：對怪傷害、移動速度、金幣、經驗。
- **可收合面板**：右上角小按鈕，點一下（或 F9）展開選項。圓點顏色：綠＝作用中、黃＝開著但未開局或被停用、灰＝全局關閉。

## 安全閥

- PvP 決鬥場、挑戰模式中自動停用。
- 用過修改功能的那一局，`/api/leaderboard` 的成績上傳會被攔下，不會上天梯。

## 安裝方式一：Chrome 擴充功能（推薦，可用 git pull 更新）

1. 下載專案：
   ```bash
   git clone https://github.com/KeplerJhih/d2s-trainer.git
   ```
2. Chrome 網址列輸入 `chrome://extensions`，打開右上角「**開發人員模式**」。
3. 按「**載入未封裝項目**」，選專案裡的 **`extension`** 資料夾。
4. 重新整理遊戲頁並登入，右上角出現「● 修改器」即載入成功。

> 若同時裝了 Tampermonkey 版，請停用其中一個，避免重複注入。

### 更新

- macOS / Linux：執行 `./update.sh`
- Windows：雙擊 `update.bat`
- 或自己在專案資料夾執行 `git pull`

更新後在遊戲面板按「↻ 熱更新」即可；若 `manifest.json` 有變，才需到 `chrome://extensions` 按 **↻ 重新載入**。

## 熱更新（不用重新整理遊戲）

展開面板，底部有兩個按鈕：

- **↻ 熱更新**：先讀擴充功能資料夾裡的 `trainer.js`（git pull 之後就是新版），讀不到再改抓 GitHub。
- **↻ GitHub**：直接抓 GitHub main 分支的最新版。

熱更新只替換修改器程式和面板；遊戲狀態、設定、已接管的欄位都保留，正在打的這局不會中斷。
只有 `manifest.json` 或 `bridge.js` 有變動時，才需要到 `chrome://extensions` 按重新載入。

## 安裝方式二：Tampermonkey

點這個連結，Tampermonkey 會跳出安裝頁：
https://raw.githubusercontent.com/KeplerJhih/d2s-trainer/main/d2s-trainer.user.js

腳本有設定 `@updateURL`，repo 更新版本號後 Tampermonkey 會自動抓新版。新版 Chrome 需在 Tampermonkey 詳細資料中開啟「允許使用者指令碼」。

## 專案結構

```
extension/manifest.json   Chrome 擴充功能設定（MV3，MAIN world、document_start 注入）
extension/trainer.js      修改器本體（唯一要改的程式碼）
extension/bridge.js       告訴頁面本機 trainer.js 的網址（熱更新用）
d2s-trainer.user.js       Tampermonkey 版，由 tools/build-userscript.sh 產生
update.sh / update.bat    git pull 更新
```

## 除錯

開啟 DevTools Console，腳本訊息以 `[D2T]` 開頭；輸入 `d2t` 可查看目前狀態。

## 原理（簡述）

遊戲每幀以狀態物件作為 `WeakMap` 的 key，腳本掛勾 `WeakMap.prototype.set` 取得狀態，再以 getter/setter 包裝玩家、技能、怪物欄位，不修改遊戲原始檔，較不受改版 hash 影響。

## 聲明

非官方工具，與 Blizzard Entertainment 及遊戲作者無關。請勿用於影響其他玩家的模式。
