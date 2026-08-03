import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireAuthzMock = vi.fn();
vi.mock('~/discord/authz.js', () => ({
  requireAuthz: (...args: unknown[]) => requireAuthzMock(...args),
}));

import { handleServerRemoveSubmit } from '~/discord/modals/server-remove-modal.js';

function interaction(overrides: Record<string, unknown> = {}): any {
  return {
    customId: 'server-remove:g1:prod',
    guildId: 'g1',
    user: { id: 'u1', tag: 'owner' },
    fields: { getTextInputValue: vi.fn().mockReturnValue('prod') },
    reply: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

beforeEach(() => {
  requireAuthzMock.mockReset();
  requireAuthzMock.mockResolvedValue(true);
});

describe('server remove modal isolation', () => {
  it('rejects a forged cross-guild custom id before authorization or deletion', async () => {
    const i = interaction({ guildId: 'g2' });
    await handleServerRemoveSubmit(i);
    expect(i.reply).toHaveBeenCalledWith(expect.objectContaining({ ephemeral: true }));
    expect(requireAuthzMock).not.toHaveBeenCalled();
  });

  it('revalidates Owner authority at modal submit time', async () => {
    requireAuthzMock.mockResolvedValue(false);
    const i = interaction();
    await handleServerRemoveSubmit(i);
    expect(requireAuthzMock).toHaveBeenCalledWith(i, 'owner');
    expect(i.fields.getTextInputValue).not.toHaveBeenCalled();
  });
});
