import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, unlinkSync } from 'node:fs';
import { closeDatabase, initDatabase } from '~/db/connection.js';
import { runMigrations } from '~/db/migrations.js';
import { buildAgentSupportRequestModal, handleAgentSupport } from '~/modules/agent-support/command.js';
import { AgentManager } from '~/modules/agent-support/manager.js';

const TEST_DB = '/tmp/rb-agentsupport-modal-test.sqlite';

beforeEach(() => {
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
  closeDatabase();
  runMigrations(initDatabase(TEST_DB));
});

afterEach(() => {
  closeDatabase();
  if (existsSync(TEST_DB)) unlinkSync(TEST_DB);
});

describe('buildAgentSupportRequestModal', () => {
  it('constructs a ModalBuilder with the correct customId and one ActionRow (no require() leak)', () => {
    const modal = buildAgentSupportRequestModal('main');
    expect(modal).toBeDefined();
    expect(modal.data.custom_id).toBe('agent_support:request:main');
    expect(modal.data.title).toMatch(/what do you need/i);
    // The discord.js ModalBuilder API exposes its child components via toJSON().components
    // in newer versions, but `.components` is also still set as a runtime property on the
    // built rows. We use toJSON() to stay type-safe across both API shapes.
    const json = modal.toJSON();
    const rows = (json.components ?? []) as any[];
    expect(rows.length).toBe(1);
    const row = rows[0];
    expect(row.components.length).toBe(1);
    const input = row.components[0];
    expect(input.custom_id).toBe('request');
    expect(input.style).toBe(2); // TextInputStyle.Paragraph
    expect(input.required).toBe(true);
  });

  it('preserves the serverId when it contains a colon', () => {
    const modal = buildAgentSupportRequestModal('tenant:server');
    expect(modal.data.custom_id).toBe('agent_support:request:tenant:server');
  });
});

describe('/agentsupport start · showModal integration', () => {
  it('shows a modal without throwing (regression: ESM "require is not defined" caused the internal error)', async () => {
    const manager = new AgentManager();
    const showModal = vi.fn().mockResolvedValue(undefined);
    const i = {
      guildId: 'g1',
      user: { id: 'u1', username: 'Alice' },
      options: {
        getSubcommand: () => 'start',
        getString: (n: string, _r?: boolean) => (n === 'server' ? 'main' : null),
        getInteger: () => null,
      },
      reply: vi.fn().mockResolvedValue(undefined),
      showModal,
    } as any;
    await expect(handleAgentSupport(i, manager)).resolves.not.toThrow();
    expect(showModal).toHaveBeenCalledTimes(1);
    const [modal] = showModal.mock.calls[0];
    expect(modal.data.custom_id).toBe('agent_support:request:main');
  });
});
