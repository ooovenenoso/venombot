import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

const nginx = readFileSync(new URL('../../deploy/nginx/venombot.conf', import.meta.url), 'utf8');
const deploy = readFileSync(new URL('../../scripts/deploy-production.sh', import.meta.url), 'utf8');

describe('production Connect webhook routing', () => {
  it('routes the exact Stripe Connect webhook path to VenomBot before the catch-all', () => {
    const exact = nginx.indexOf('location = /stripe/connect');
    const catchAll = nginx.indexOf('location / {');
    expect(exact).toBeGreaterThan(-1);
    expect(catchAll).toBeGreaterThan(exact);
    const block = nginx.slice(exact, nginx.indexOf('\n    }', exact));
    expect(block).toContain('proxy_pass http://127.0.0.1:7301;');
  });

  it('validates and reloads Nginx as part of the rollback-aware deployment', () => {
    expect(deploy).toContain('install -o root -g root -m 0644 "$ROOT/deploy/nginx/venombot.conf" "$NGINX_TARGET"');
    expect(deploy).toContain('nginx -t');
    expect(deploy).toContain('systemctl reload nginx.service');
    expect(deploy).toContain('NGINX_CHANGED=1');
  });
});
