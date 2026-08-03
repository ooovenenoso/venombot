import { describe, it, beforeEach, expect } from 'vitest';
import {
  isAuditThrottled,
  auditThrottleStats,
  __resetAuditThrottleForTests,
} from '~/discord/audit-throttle.js';

const GUILD = '111111111111111111';
const WEBHOOK_ID = '888888888888888888';
const HUMAN_ID = '999999999999999999';
const ACTION = 'send.ok';

beforeEach(() => {
  __resetAuditThrottleForTests();
});

describe('audit-throttle (Turno 12 — coalesce bot/webhook audit)', () => {
  it('first call within window is not throttled', () => {
    expect(isAuditThrottled(GUILD, WEBHOOK_ID, ACTION)).toBe(false);
  });

  it('second call within 1s for same key is throttled', () => {
    expect(isAuditThrottled(GUILD, WEBHOOK_ID, ACTION)).toBe(false);
    expect(isAuditThrottled(GUILD, WEBHOOK_ID, ACTION)).toBe(true);
  });

  it('throttle stats increment on every drop', () => {
    isAuditThrottled(GUILD, WEBHOOK_ID, ACTION); // ok
    isAuditThrottled(GUILD, WEBHOOK_ID, ACTION); // throttled
    isAuditThrottled(GUILD, WEBHOOK_ID, ACTION); // throttled
    expect(auditThrottleStats().throttled).toBe(2);
  });

  it('different actorId → independent throttle', () => {
    isAuditThrottled(GUILD, WEBHOOK_ID, ACTION);
    expect(isAuditThrottled(GUILD, HUMAN_ID, ACTION)).toBe(false);
  });

  it('different action → independent throttle', () => {
    isAuditThrottled(GUILD, WEBHOOK_ID, 'send.ok');
    expect(isAuditThrottled(GUILD, WEBHOOK_ID, 'send.failed')).toBe(false);
  });

  it('different guild → independent throttle', () => {
    isAuditThrottled(GUILD, WEBHOOK_ID, ACTION);
    expect(isAuditThrottled('222222222222222222', WEBHOOK_ID, ACTION)).toBe(
      false,
    );
  });

  it('throttle window expires after 1s', async () => {
    expect(isAuditThrottled(GUILD, WEBHOOK_ID, ACTION)).toBe(false);
    expect(isAuditThrottled(GUILD, WEBHOOK_ID, ACTION)).toBe(true);
    await new Promise((r) => setTimeout(r, 1100));
    expect(isAuditThrottled(GUILD, WEBHOOK_ID, ACTION)).toBe(false);
  });

  it('reset clears the throttle state', () => {
    isAuditThrottled(GUILD, WEBHOOK_ID, ACTION);
    isAuditThrottled(GUILD, WEBHOOK_ID, ACTION); // throttled
    __resetAuditThrottleForTests();
    expect(isAuditThrottled(GUILD, WEBHOOK_ID, ACTION)).toBe(false);
    expect(auditThrottleStats().throttled).toBe(0);
  });
});
