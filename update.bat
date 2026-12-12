@echo off
chcp 65001 >nul
REM Windows：拉最新版，然後到 chrome://extensions 按擴充功能上的「重新載入」
cd /d "%~dp0"
git pull --ff-only
echo.
echo 已更新到最新版。
echo 請到 chrome://extensions，在「D2 Survivors 修改器」上按重新載入，再重新整理遊戲頁。
pause
