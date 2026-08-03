#!/usr/bin/env bash
set -euo pipefail
[[ "${EUID}" -eq 0 ]] || { echo 'deploy-production.sh must run as root' >&2; exit 1; }
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RELEASES=/opt/venombot/releases
CURRENT=/opt/venombot/current
STATE=/var/lib/venombot
CONFIG=/etc/venombot
SECURE="$CONFIG/secure"
ENV_FILE="$CONFIG/venombot.env"
REVISION="$(git -C "$ROOT" rev-parse --short=12 HEAD)"
RELEASE="$RELEASES/$(date -u +%Y%m%dT%H%M%SZ)-$REVISION"
PREVIOUS="$(readlink -f "$CURRENT" 2>/dev/null || true)"
SWAPPED=0
NGINX_TARGET="${VENOM_NGINX_SITE_PATH:-}"
NGINX_ENABLED="/etc/nginx/sites-enabled/$(basename "$NGINX_TARGET")"
NGINX_STALE_ENABLED=/etc/nginx/sites-enabled/venombot
NGINX_BACKUP=""
NGINX_CHANGED=0

rollback() {
  local code="$1"
  if (( NGINX_CHANGED == 1 )); then
    if [[ -n "$NGINX_BACKUP" && -f "$NGINX_BACKUP" ]]; then
      install -o root -g root -m 0644 "$NGINX_BACKUP" "$NGINX_TARGET"
    else
      rm -f "$NGINX_TARGET" "$NGINX_ENABLED"
    fi
    nginx -t >/dev/null 2>&1 && systemctl reload nginx.service || true
  fi
  if (( SWAPPED == 1 )) && [[ -n "$PREVIOUS" && -d "$PREVIOUS" ]]; then
    echo "Deployment failed; rolling back to $PREVIOUS" >&2
    ln -sfn "$PREVIOUS" /opt/venombot/current.rollback
    mv -Tf /opt/venombot/current.rollback "$CURRENT"
    systemctl restart venombot.service || true
  fi
  exit "$code"
}
trap 'code=$?; (( code == 0 )) || rollback "$code"' EXIT

cd "$ROOT"
npm run build
id venombot >/dev/null 2>&1 || useradd --system --home-dir "$STATE" --create-home --shell /usr/sbin/nologin venombot
install -d -o root -g venombot -m 0750 /opt/venombot "$RELEASES" "$CONFIG" "$SECURE"
install -d -o venombot -g venombot -m 0700 "$STATE" "$STATE/logs" "$STATE/backups"

# /etc/venombot is canonical after first bootstrap. Existing key material and
# rotation variables are never reconstructed from the repository on redeploy.
python3 - "$ROOT/.env" "$SECURE" "$ENV_FILE" <<'PY'
from pathlib import Path
import base64,os,secrets,sys,tempfile
source,secure,out=map(Path,sys.argv[1:])
secure.mkdir(parents=True,exist_ok=True)
def parse(path):
    values={}
    if not path.exists(): return values
    for line in path.read_text().splitlines():
        s=line.strip()
        if s and not s.startswith('#') and '=' in s:
            k,v=s.split('=',1); values[k]=v
    return values
existing=parse(out)
values=dict(existing) if existing else parse(source)
if not values: raise SystemExit('No production environment exists and repository .env is missing/empty.')
if not existing:
    for k,v in list(values.items()):
        if not k.endswith('_FILE') or not v: continue
        src=Path(v)
        if src.exists():
            dst=secure/src.name
            if not dst.exists():
                fd,tmp=tempfile.mkstemp(dir=secure,prefix=f'.{dst.name}.')
                os.close(fd); Path(tmp).write_bytes(src.read_bytes()); os.chmod(tmp,0o640); os.replace(tmp,dst)
            values[k]=str(dst)
for name,var in [('venombot_webhook_master_key','VENOM_WEBHOOK_MASTER_KEY_FILE'),('venombot_backup_key',None)]:
    dst=secure/name
    if not dst.exists():
        fd,tmp=tempfile.mkstemp(dir=secure,prefix=f'.{name}.')
        os.close(fd); Path(tmp).write_text(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip('='))
        os.chmod(tmp,0o640); os.replace(tmp,dst)
    if var and var not in values: values[var]=str(dst)
values.update({
 'BRAND_NAME':'VenomBot',
 'VENOM_SUPPORT_EMAIL':values.get('VENOM_SUPPORT_EMAIL','support@example.com'),
 'DATA_DIR':'/var/lib/venombot',
 'DB_PATH':'/var/lib/venombot/rustbridge.sqlite',
 'VENOM_ENTITLEMENT_MODE':'observe',
 'DISCORD_COMMAND_SCOPE':'staged',
 'VENOM_RCON_KEY_VERSION':values.get('VENOM_RCON_KEY_VERSION','1'),
 'VENOM_WEBHOOK_KEY_VERSION':values.get('VENOM_WEBHOOK_KEY_VERSION','1'),
 'VENOM_HTTP_BODY_MAX_BYTES':values.get('VENOM_HTTP_BODY_MAX_BYTES','262144'),
 'VENOM_HTTP_REQUEST_TIMEOUT_MS':values.get('VENOM_HTTP_REQUEST_TIMEOUT_MS','15000'),
 'VENOM_HTTP_RATE_LIMIT_PER_MINUTE':values.get('VENOM_HTTP_RATE_LIMIT_PER_MINUTE','120'),
 'VENOM_TRUSTED_PROXY_ADDRESSES':values.get('VENOM_TRUSTED_PROXY_ADDRESSES','127.0.0.1,::1'),
})
fd,tmp=tempfile.mkstemp(dir=out.parent,prefix='.venombot.env.')
os.close(fd); Path(tmp).write_text('\n'.join(f'{k}={v}' for k,v in sorted(values.items()))+'\n')
os.chmod(tmp,0o640); os.replace(tmp,out)
PY
chown -R root:venombot "$CONFIG"
chmod 0750 "$CONFIG" "$SECURE"
chmod 0640 "$ENV_FILE" "$SECURE"/*

# Build an immutable release and smoke-test it as the actual service user
# before stopping or switching the running service.
rsync -a --exclude='/.git/' --exclude='/.env' --exclude='/data/' --exclude='/logs/' "$ROOT/" "$RELEASE/"
chown -R root:venombot "$RELEASE"
chmod -R g+rX,o-rwx "$RELEASE"
chmod 0750 "$RELEASE/scripts/venom-watchdog.sh" "$RELEASE/scripts/venom-backup.mjs"
runuser -u venombot -- test -r "$RELEASE/package.json"
runuser -u venombot -- test -x "$RELEASE/node_modules/.bin/tsx"
runuser -u venombot -- sh -c "cd '$RELEASE' && /usr/bin/node -e \"import('rce.js').then(m=>{if(!m.QuickChat||!m.RCEEvent)process.exit(2)})\""

for unit in venombot.service venombot-backup.service venombot-backup.timer venombot-watchdog.service venombot-watchdog.timer; do
  install -o root -g root -m 0644 "$ROOT/deploy/systemd/$unit" "/etc/systemd/system/$unit"
done
systemctl daemon-reload
systemctl enable venombot.service venombot-backup.timer venombot-watchdog.timer

# Only the one-time state bootstrap requires stopping before copying SQLite.
if [[ ! -f "$STATE/rustbridge.sqlite" ]]; then
  systemctl stop venombot.service 2>/dev/null || true
  python3 - "$ROOT/data/rustbridge.sqlite" "$STATE/rustbridge.sqlite" <<'PY'
import sqlite3,sys
src,dst=sys.argv[1:]
a=sqlite3.connect(f'file:{src}?mode=ro',uri=True); b=sqlite3.connect(dst)
a.backup(b); b.close(); a.close()
PY
fi
chown venombot:venombot "$STATE/rustbridge.sqlite"; chmod 0600 "$STATE/rustbridge.sqlite"

# One-time transition from the legacy in-place directory to a versioned release.
if [[ -d "$CURRENT" && ! -L "$CURRENT" ]]; then
  LEGACY="$RELEASES/legacy-$(date -u +%Y%m%dT%H%M%SZ)"
  mv "$CURRENT" "$LEGACY"
  PREVIOUS="$LEGACY"
fi
ln -sfn "$RELEASE" /opt/venombot/current.next
mv -Tf /opt/venombot/current.next "$CURRENT"
SWAPPED=1
systemctl restart venombot.service
ready=000
for _ in $(seq 1 60); do
  ready="$(curl -sS -o /tmp/venombot-deploy-ready.json -w '%{http_code}' --max-time 3 http://127.0.0.1:7301/readyz || true)"
  [[ "$ready" == 200 ]] && break
  sleep 1
done
if [[ "$ready" != 200 ]]; then
  echo "New release failed readiness with HTTP $ready" >&2
  cat /tmp/venombot-deploy-ready.json >&2 2>/dev/null || true
  false
fi

# Publish the exact Connect webhook route only after the new application is
# ready. Keep a rollback copy so an invalid or failed Nginx reload cannot leave
# the public endpoint pointing at a half-deployed service.
if command -v nginx >/dev/null 2>&1 && [[ -n "$NGINX_TARGET" ]]; then
  if [[ -f "$NGINX_TARGET" ]]; then
    NGINX_BACKUP="$(mktemp /tmp/venombot-nginx.XXXXXX)"
    cp "$NGINX_TARGET" "$NGINX_BACKUP"
  fi
  NGINX_CHANGED=1
  install -o root -g root -m 0644 "$ROOT/deploy/nginx/venombot.conf" "$NGINX_TARGET"
  ln -sfn "$NGINX_TARGET" "$NGINX_ENABLED"
  if [[ "$NGINX_STALE_ENABLED" != "$NGINX_ENABLED" ]]; then
    rm -f "$NGINX_STALE_ENABLED"
  fi
  nginx -t
  systemctl reload nginx.service
fi
systemctl start venombot-backup.service
systemctl restart venombot-backup.timer venombot-watchdog.timer
SWAPPED=0
NGINX_CHANGED=0
trap - EXIT
[[ -z "$NGINX_BACKUP" ]] || rm -f "$NGINX_BACKUP"
printf 'VenomBot production deployment complete: %s\n' "$RELEASE"
