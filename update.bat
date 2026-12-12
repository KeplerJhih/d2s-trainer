@echo off
chcp 65001 >nul
REM Windows：拉最新版，然後到 chrome://extensions 按擴充功能上的「重新載入」
cd /d "%~dp0"
git pull --ff-only
echo.
echo 已更新到最新版。
echo 在遊戲面板按「熱更新」即可套用；若 manifest.json 有變動，才需到 chrome://extensions 按重新載入。
pause
