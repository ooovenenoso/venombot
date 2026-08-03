import { beforeEach, describe, expect, it } from 'vitest';
import {
  shouldSendCooldownAnnouncement,
  resetKitSpamHistory,
} from '../../src/modules/kits/spam-guard.js';

describe('shouldSendCooldownAnnouncement', () => {
  beforeEach(() => {
    resetKitSpamHistory();
  });

  it('allows the first announcement of the minute', () => {
    expect(shouldSendCooldownAnnouncement('SamplePlayer', 60_000)).toBe(true);
  });

  it('denies a second announcement inside the same minute window', () => {
    expect(shouldSendCooldownAnnouncement('SamplePlayer', 60_000)).toBe(true);
    expect(shouldSendCooldownAnnouncement('SamplePlayer', 60_500)).toBe(false);
  });

  it('re-allows after a full minute has passed', () => {
    expect(shouldSendCooldownAnnouncement('SamplePlayer', 60_000)).toBe(true);
    expect(shouldSendCooldownAnnouncement('SamplePlayer', 120_500)).toBe(true);
  });
});