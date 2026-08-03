/**
 * Tests for the killfeed message formatters.
 *
 * Covers:
 *   - formatSayLine: per-KillType color + bold + glyph + verb
 *   - formatKillLine: emoji + discord @mention rendering
 *   - emojiByEntity: lookup + cactus variant fallback
 */
import { describe, it, expect } from 'vitest';
import {
  formatSayLine,
  formatKillLine,
  formatKillEmbed,
  emojiByEntity,
} from '~/modules/killfeed/messages.js';
import type { ClassifiedParticipant } from '~/modules/killfeed/classifier.js';

function participant(overrides: Partial<ClassifiedParticipant>): ClassifiedParticipant {
  return {
    ign: 'X',
    type: 'Player',
    entityId: null,
    discordId: null,
    discordTag: null,
    steamId: null,
    ...overrides,
  };
}

describe('formatSayLine', () => {
  it('PvP: victim (red) + glyph, verb in white, killer in blue', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({ ign: 'Bob', type: 'Player' }),
    });
    expect(line).toBe(
      '<color=#FF4444><b>⚔ Alice</b></color> ' +
        '<color=#FFFFFF><b>down</b></color> ' +
        '<color=#4A9EFF><b>Bob</b></color>',
    );
  });

  it('Npc: victim (red) + glyph, verb in white, killer entity in blue', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({ ign: 'bear', type: 'Npc', entityId: 'bear' }),
    });
    expect(line).toBe(
      '<color=#FF4444><b>☠ Alice</b></color> ' +
        '<color=#FFFFFF><b>downed by</b></color> ' +
        '<color=#4A9EFF><b>bear</b></color>',
    );
  });

  it('Entity: victim (red) + glyph, verb in white, killer entity in blue', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({
        ign: 'teslacoil',
        type: 'Entity',
        entityId: 'teslacoil',
      }),
    });
    expect(line).toBe(
      '<color=#FF4444><b>⚡ Alice</b></color> ' +
        '<color=#FFFFFF><b>eliminated by</b></color> ' +
        '<color=#4A9EFF><b>teslacoil</b></color>',
    );
  });

  it('Natural: victim (red) + glyph, verb in white, cause in blue', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({
        ign: 'thirst',
        type: 'Natural',
        entityId: 'thirst',
      }),
    });
    expect(line).toBe(
      '<color=#FF4444><b>💀 Alice</b></color> ' +
        '<color=#FFFFFF><b>eliminated by</b></color> ' +
        '<color=#4A9EFF><b>thirst</b></color>',
    );
  });

  it('uses exactly three colors regardless of kill type (red/white/blue)', () => {
    // Defensive: pin the palette to a fixed 3-color set so a future
    // change doesn't accidentally re-introduce the per-type palette
    // (#FF8C00, #C0392B, #7F8C8D).
    const types: Array<{ killer: Parameters<typeof formatSayLine>[0]['killer'] }> = [
      { killer: participant({ ign: 'Bob', type: 'Player' }) },
      { killer: participant({ ign: 'bear', type: 'Npc', entityId: 'bear' }) },
      {
        killer: participant({
          ign: 'teslacoil',
          type: 'Entity',
          entityId: 'teslacoil',
        }),
      },
      {
        killer: participant({
          ign: 'thirst',
          type: 'Natural',
          entityId: 'thirst',
        }),
      },
    ];
    for (const { killer } of types) {
      const line = formatSayLine({
        victim: participant({ ign: 'Alice' }),
        killer,
      });
      const colors = Array.from(line.matchAll(/<color=(#[0-9A-Fa-f]+)>/g)).map(
        (m) => m[1].toUpperCase(),
      );
      expect(colors).toEqual(['#FF4444', '#FFFFFF', '#4A9EFF']);
    }
  });

  it('with KD: a fourth gray (#AAAAAA) token appears only for the KD suffix', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({ ign: 'Bob', type: 'Player' }),
      victimKd: '0.5',
      killerKd: '2.5',
    });
    const colors = Array.from(line.matchAll(/<color=(#[0-9A-Fa-f]+)>/g)).map(
      (m) => m[1].toUpperCase(),
    );
    // red(Alice) gray(0.5) white(down) blue(Bob) gray(2.5)
    expect(colors).toEqual([
      '#FF4444',
      '#AAAAAA',
      '#FFFFFF',
      '#4A9EFF',
      '#AAAAAA',
    ]);
  });

  it('PvP with KD: KD appears in a separate gray token next to each name', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({ ign: 'Bob', type: 'Player' }),
      victimKd: '0.5',
      killerKd: '2.5',
    });
    // KD is wrapped in its own <color=#AAAAAA> tag so it reads as
    // metadata, distinct from the name's red/blue.
    expect(line).toBe(
      '<color=#FF4444><b>⚔ Alice</b></color> ' +
        '<color=#AAAAAA><b>(0.5)</b></color> ' +
        '<color=#FFFFFF><b>down</b></color> ' +
        '<color=#4A9EFF><b>Bob</b></color> ' +
        '<color=#AAAAAA><b>(2.5)</b></color>',
    );
  });

  it('PvP with only victimKd set: killer shows no KD suffix', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({ ign: 'Bob', type: 'Player' }),
      victimKd: '0.5',
      killerKd: null,
    });
    expect(line).toBe(
      '<color=#FF4444><b>⚔ Alice</b></color> ' +
        '<color=#AAAAAA><b>(0.5)</b></color> ' +
        '<color=#FFFFFF><b>down</b></color> ' +
        '<color=#4A9EFF><b>Bob</b></color>',
    );
  });

  it('Npc kills show victimKd only (killer is not a Player, so no killer stats)', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({ ign: 'bear', type: 'Npc', entityId: 'bear' }),
      victimKd: '2.0',
      killerKd: null,
    });
    expect(line).toBe(
      '<color=#FF4444><b>☠ Alice</b></color> ' +
        '<color=#AAAAAA><b>(2.0)</b></color> ' +
        '<color=#FFFFFF><b>downed by</b></color> ' +
        '<color=#4A9EFF><b>bear</b></color>',
    );
  });

  it('renders a greed death instead of the raw Explosion cause', () => {
    const line = formatSayLine({victim:participant({ign:'SamplePlayer'}),killer:participant({ign:'Explosion',type:'Natural',entityId:'Explosion'}),greed:true});
    expect(line).toContain('SamplePlayer');
    expect(line).toContain('was consumed by their greed');
    expect(line).not.toContain('Explosion');
  });

  it('produces balanced Rich Text (every open tag is closed)', () => {
    const line = formatSayLine({
      victim: participant({ ign: 'A' }),
      killer: participant({ ign: 'B', type: 'Player' }),
    });
    const opens = (line.match(/<(color|b|size|i|u|s|mark)=?[^>]*>/g) ?? []).length;
    const closes = (line.match(/<\/(color|b|size|i|u|s|mark)>/g) ?? []).length;
    expect(opens).toBe(closes);
    // We always emit one <color> and one <b>, both closed.
    expect(opens).toBeGreaterThanOrEqual(2);
  });
});

describe('formatKillLine (Discord #killfeed)', () => {
  it('includes a discord @mention when the victim is linked', () => {
    const line = formatKillLine({
      victim: participant({
        ign: 'Alice',
        discordId: '111',
        discordTag: 'alice#1',
      }),
      killer: participant({ ign: 'Bob' }),
    });
    expect(line).toBe('☠ Alice (<@111>) killed by Bob');
  });

  it('includes a discord @mention when both sides are linked', () => {
    const line = formatKillLine({
      victim: participant({ ign: 'Alice', discordId: '111' }),
      killer: participant({ ign: 'Bob', discordId: '222' }),
    });
    expect(line).toBe('☠ Alice (<@111>) killed by Bob (<@222>)');
  });

  it('uses the boar emoji for an NPC entity id', () => {
    const line = formatKillLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({ ign: 'boar', type: 'Npc', entityId: 'boar' }),
    });
    expect(line).toBe('☠ Alice killed by 🐗 boar');
  });

  it('omits the trailing space when the entity has no emoji', () => {
    const line = formatKillLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({
        ign: 'mystery',
        type: 'Npc',
        entityId: 'unknown-thing',
      }),
    });
    expect(line.endsWith(' ')).toBe(false);
  });

  it('renders the Natural-cause emoji after the cause name', () => {
    const line = formatKillLine({
      victim: participant({ ign: 'Alice' }),
      killer: participant({
        ign: 'thirst',
        type: 'Natural',
        entityId: 'thirst',
      }),
    });
    expect(line).toBe('☠ Alice died of thirst 💧');
  });
});

describe('emojiByEntity', () => {
  it('returns the boar emoji', () => {
    expect(emojiByEntity('boar')).toBe('🐗');
  });

  it('handles the dotted namespaced entity ids', () => {
    expect(emojiByEntity('patrolhelicopter.entity')).toBe('🚁');
  });

  it('matches cactus variants by prefix', () => {
    expect(emojiByEntity('cactus-3')).toBe('🌵');
    expect(emojiByEntity('cactus-7')).toBe('🌵');
  });

  it('returns an empty string for unknown entities', () => {
    expect(emojiByEntity('mystery-thing')).toBe('');
  });

  it('handles null/undefined gracefully', () => {
    expect(emojiByEntity(null)).toBe('');
    expect(emojiByEntity(undefined)).toBe('');
  });
});

describe('formatKillEmbed (Discord #killfeed embed)', () => {
  const killedAt = 1700000000000;

  it('renders a PvP embed with red color, 3 inline fields, footer + timestamp', () => {
    const embed = formatKillEmbed({
      victim: participant({
        ign: 'Alice',
        discordId: '111',
        discordTag: 'alice#1',
      }),
      killer: participant({ ign: 'Bob' }),
      serverId: 'main',
      killedAt,
    });
    expect(embed.title).toBe('☠ main · Kill');
    expect(embed.color).toBe(0xff4444); // PvP red
    expect(embed.fields).toHaveLength(3);
    expect(embed.fields[0]).toEqual({
      name: '⚔ Killer',
      value: 'Bob',
      inline: true,
    });
    expect(embed.fields[1]).toEqual({
      name: '💀 Victim',
      value: 'Alice\n<@111>',
      inline: true,
    });
    expect(embed.fields[2]).toEqual({
      name: '📜 Action',
      value: 'killed by',
      inline: true,
    });
    expect(embed.footer.text).toBe('Server: main');
    expect(embed.timestamp).toBe(new Date(killedAt).toISOString());
  });

  it('renders an Npc embed with orange color and the "slain by a" verb', () => {
    const embed = formatKillEmbed({
      victim: participant({ ign: 'Alice' }),
      killer: participant({
        ign: 'boar',
        type: 'Npc',
        entityId: 'boar',
      }),
      serverId: 'main',
      killedAt,
    });
    expect(embed.color).toBe(0xff8c00); // Npc orange
    expect(embed.fields[2].value).toBe('slain by a');
  });

  it('renders an Entity embed with muted red and "destroyed by a" verb', () => {
    const embed = formatKillEmbed({
      victim: participant({ ign: 'Alice' }),
      killer: participant({
        ign: 'teslacoil',
        type: 'Entity',
        entityId: 'teslacoil',
      }),
      serverId: 'main',
      killedAt,
    });
    expect(embed.color).toBe(0xc0392b); // Entity muted red
    expect(embed.fields[2].value).toBe('destroyed by a');
  });

  it('renders a Natural embed with gray and "succumbed to" verb', () => {
    const embed = formatKillEmbed({
      victim: participant({ ign: 'Alice' }),
      killer: participant({
        ign: 'thirst',
        type: 'Natural',
        entityId: 'thirst',
      }),
      serverId: 'main',
      killedAt,
    });
    expect(embed.color).toBe(0x7f8c8d); // Natural gray
    expect(embed.fields[2].value).toBe('succumbed to');
  });

  it('omits the <@id> line for participants without a discord link', () => {
    const embed = formatKillEmbed({
      victim: participant({ ign: 'Alice' }),
      killer: participant({ ign: 'Bob' }),
      serverId: 'main',
      killedAt,
    });
    expect(embed.fields[0].value).toBe('Bob');
    expect(embed.fields[1].value).toBe('Alice');
  });

  it('renders BOTH sides linked when both killer and victim have a discord link', () => {
    const embed = formatKillEmbed({
      victim: participant({ ign: 'Alice', discordId: '111' }),
      killer: participant({ ign: 'Bob', discordId: '222' }),
      serverId: 'main',
      killedAt,
    });
    expect(embed.fields[0].value).toBe('Bob\n<@222>');
    expect(embed.fields[1].value).toBe('Alice\n<@111>');
  });

  it('renders greed as the killer and the special English action', () => {
    const embed=formatKillEmbed({victim:participant({ign:'SamplePlayer'}),killer:participant({ign:'Explosion',type:'Natural',entityId:'Explosion'}),serverId:'main',killedAt,greed:true});
    expect(embed.title).toBe('☠ main · Greed');
    expect(embed.fields[0].value).toBe('Greed');
    expect(embed.fields[2].value).toBe('was consumed by their greed');
  });

  it('keeps the embed shape stable: title + color + 3 fields + footer + timestamp', () => {
    const embed = formatKillEmbed({
      victim: participant({ ign: 'A' }),
      killer: participant({ ign: 'B' }),
      serverId: 'x',
      killedAt,
    });
    expect(Object.keys(embed).sort()).toEqual(
      ['color', 'fields', 'footer', 'timestamp', 'title'].sort(),
    );
    expect(embed.fields.every((f) => f.inline === true)).toBe(true);
  });
});