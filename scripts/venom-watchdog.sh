#!/usr/bin/env bash
set -euo pipefail
READY_URL="${VENOM_READY_URL:-http://127.0.0.1:7301/readyz}"
STATE_DIR="${VENOM_STATE_DIR:-/var/lib/venombot}"
MAX_BACKUP_AGE="${VENOM_MAX_BACKUP_AGE_SECONDS:-129600}"
MAX_DISK_PERCENT="${VENOM_MAX_DISK_PERCENT:-90}"

ready_body="$(mktemp)"
trap 'rm -f "$ready_body"' EXIT
if ! curl --silent --show-error --fail --max-time 10 "$READY_URL" >"$ready_body"; then
  printf '{"ok":false,"alert":"readiness_failed","body":%q}\n' "$(tr '\n' ' ' <"$ready_body")" >&2
  exit 2
fi

latest="$(find "$STATE_DIR/backups" -maxdepth 1 -type f -name 'venombot-*.sqlite.aesgcm' -printf '%T@ %p\n' 2>/dev/null | sort -nr | head -1 || true)"
if [[ -z "$latest" ]]; then
  printf '{"ok":false,"alert":"backup_missing"}\n' >&2
  exit 2
fi
latest_epoch="${latest%%.*}"
now="$(date +%s)"
if (( now - latest_epoch > MAX_BACKUP_AGE )); then
  printf '{"ok":false,"alert":"backup_stale","age_seconds":%d}\n' "$((now-latest_epoch))" >&2
  exit 2
fi

disk_percent="$(df -P "$STATE_DIR" | tail -1 | tr -s ' ' | cut -d' ' -f5 | tr -d '%')"
if (( disk_percent >= MAX_DISK_PERCENT )); then
  printf '{"ok":false,"alert":"disk_pressure","used_percent":%d}\n' "$disk_percent" >&2
  exit 2
fi
printf '{"ok":true,"readiness":true,"backup_age_seconds":%d,"disk_used_percent":%d}\n' "$((now-latest_epoch))" "$disk_percent"
