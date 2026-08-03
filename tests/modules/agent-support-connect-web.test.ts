import { describe, expect, it } from 'vitest';
import { agentSupportAdminCommandData } from '~/modules/agent-support/admin-command.js';

describe('AgentSupport Connect Discord UX', () => {
  it('keeps Discord as one simple web-dashboard entry point', () => {
    const command = agentSupportAdminCommandData as any;
    expect(command.options.length).toBeLessThanOrEqual(25);
    const connectCommands = command.options.filter((option: any) => option.name.startsWith('connect'));
    expect(connectCommands).toHaveLength(1);
    expect(connectCommands[0].name).toBe('connect');
    expect(connectCommands[0].description.toLowerCase()).toContain('dashboard');
    expect(connectCommands[0].options ?? []).toHaveLength(0);
  });
});
