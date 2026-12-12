#!/usr/bin/env bash
# 由 extension/trainer.js 產生 Tampermonkey 版 d2s-trainer.user.js
# 修改功能只改 extension/trainer.js，再跑這支腳本，兩個版本就會同步。
set -euo pipefail
cd "$(dirname "$0")/.."
ver=$(grep -o '"version": *"[^"]*"' extension/manifest.json | sed 's/.*"\([^"]*\)"$/\1/')
{
  sed "s/^\/\/ @version .*/\/\/ @version      $ver/" tools/userscript-header.txt
  echo
  cat extension/trainer.js
} > d2s-trainer.user.js
echo "d2s-trainer.user.js -> v$ver"
