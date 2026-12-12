// 在擴充功能的隔離環境執行：把本機 trainer.js 的網址告訴頁面，給「熱更新」按鈕使用。
// 未封裝載入的擴充功能，git pull 之後這個網址就會拿到新檔案，不必重新載入擴充功能。
document.documentElement.dataset.d2tSrc = chrome.runtime.getURL('trainer.js');
