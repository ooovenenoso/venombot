import { describe, expect, it } from 'vitest';
import { venomCommandData } from '~/modules/venom/command.js';

describe('/venom command contract', () => {
  it('requires Manage Server by Discord default and exposes the secure billing lifecycle', () => {
    expect(venomCommandData.default_member_permissions).toBe('32');
    expect((venomCommandData.options ?? []).map((option: any) => option.name)).toEqual([
      'setup', 'status', 'billing', 'control', 'servers', 'diagnostics', 'checkout', 'portal',
      'add-slots', 'remove-slots', 'cancel', 'support',
    ]);
    for (const name of ['setup', 'checkout']) {
      const command = (venomCommandData.options ?? []).find((option: any) => option.name === name) as any;
      expect(command.options[0]).toMatchObject({ name: 'slots', required: true, min_value: 1, max_value: 100 });
    }
    const servers = (venomCommandData.options ?? []).find((option: any) => option.name === 'servers') as any;
    expect(servers.options[0].choices.map((choice: any) => choice.value)).toEqual(['list', 'add', 'remove']);
    const support = (venomCommandData.options ?? []).find((option: any) => option.name === 'support') as any;
    expect(support.options[0].choices.map((choice: any) => choice.value)).toEqual([
      'info', 'reconcile', 'suspend', 'reactivate', 'ban', 'grant-internal', 'recover', 'leave-guild', 'events',
    ]);
  });
});
