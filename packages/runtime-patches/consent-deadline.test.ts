import { describe, expect, it } from 'vitest';

/**
 * Mirrors AccessRelay patch 0002 behavior: while awaiting_consent, extend
 * composition.deadline by the elapsed wait so the 90s budget does not tick.
 */
function pauseDeadlineDuringConsent(
  composition: { deadline: number; consentPausedMs?: number },
  waitMs: number,
  now: number,
): void {
  composition.deadline += waitMs;
  composition.consentPausedMs = (composition.consentPausedMs || 0) + waitMs;
  void now;
}

describe('consent deadline pause', () => {
  it('extends deadline by consent wait so a 30s read does not burn the 90s budget', () => {
    const started = 1_000_000;
    const composition = { deadline: started + 90_000, consentPausedMs: 0 };
    const consentWaitMs = 30_000;
    pauseDeadlineDuringConsent(composition, consentWaitMs, started + consentWaitMs);

    const elapsedSinceRunStart = 30_000 + 5_000; // 30s consent + 5s work
    const effectiveRemaining = composition.deadline - (started + elapsedSinceRunStart);
    expect(composition.consentPausedMs).toBe(30_000);
    expect(effectiveRemaining).toBe(85_000);
  });
});
