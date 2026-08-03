#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

pkill -f "rustbridge/dist/index.js" 2>/dev/null || true
pkill -f "tsx watch src/index.ts"    2>/dev/null || true

npm run build

mkdir -p data logs
nohup node dist/index.js > logs/bot.log 2>&1 &
echo $! > data/bot.pid
echo "rustbridge started (pid $(cat data/bot.pid))"