import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BRAND } from '~/brand.js';

function sourceFiles(root: string): string[] {
  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : entry.name.endsWith('.ts') ? [path] : [];
  });
}

describe('VenomBot brand contract', () => {
  it('exposes the Phase 7 central brand tokens', () => {
    expect(BRAND).toMatchObject({
      name: 'VenomBot', shortName: 'venom', categoryName: 'venombot',
      footer: 'VenomBot • Rust Console server management', primaryColor: 0x39ff14,
    });
  });

  it('contains no legacy user-facing RustBridge text in source', () => {
    const allowedInternalFilenameFiles = new Set(['src/env.ts', 'src/db/connection.ts']);
    const offenders = sourceFiles('src').flatMap((path) => {
      const normalized = path.replaceAll('\\', '/');
      if (allowedInternalFilenameFiles.has(normalized)) return [];
      return /rustbridge/i.test(readFileSync(path, 'utf8')) ? [normalized] : [];
    });
    expect(offenders).toEqual([]);
  });

  it('uses VenomBot package metadata without becoming publishable', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg).toMatchObject({ name: 'venombot', private: true });
    expect(pkg.description).toContain('Rust Console Edition');
  });
});
