#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -f data/bot.pid ]]; then
  kill "$(cat data/bot.pid)" 2>/dev/null || true
  rm -f data/bot.pid
  echo "rustbridge stopped"
else
  pkill -f "rustbridge/dist/index.js" 2>/dev/null || true
  echo "rustbridge stopped (via pkill)"
fi