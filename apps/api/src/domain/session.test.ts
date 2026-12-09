import { describe, expect, it } from 'vitest';
import { mintFundedSession, verifyFundedSession } from './session.js';

describe('funded session HMAC', () => {
  const secret = 'test-session-signing-secret-32chars!!';
  const now = new Date('2026-12-08T12:00:00.000Z');

  it('mints and verifies a coordinator-bound session', () => {
    const minted = mintFundedSession({
      origin: 'http://plan.localtest.me:8080',
      secret,
      now,
      maxRuns: 3,
      maxConcurrent: 2,
      inferenceBaseUrl: 'http://127.0.0.1:8787/api/v1/inference/v1',
    });
    const claims = verifyFundedSession(minted.token, secret, now, 'http://plan.localtest.me:8080');
    expect(claims.sid).toBe(minted.sessionId);
    expect(claims.origin).toBe('http://plan.localtest.me:8080');
    expect(claims.maxRuns).toBe(3);
  });

  it('rejects missing origin, wrong origin, and tampered tokens', () => {
    const minted = mintFundedSession({
      origin: 'http://plan.localtest.me:8080',
      secret,
      now,
      maxRuns: 3,
      maxConcurrent: 2,
      inferenceBaseUrl: 'http://127.0.0.1:8787/api/v1/inference/v1',
    });
    expect(() => verifyFundedSession(minted.token, secret, now)).toThrow(/Origin header is required/);
    expect(() => verifyFundedSession(minted.token, secret, now, '   ')).toThrow(
      /Origin header is required/,
    );
    expect(() =>
      verifyFundedSession(minted.token, secret, now, 'http://evil.example'),
    ).toThrow(/origin mismatch/);
    expect(() =>
      verifyFundedSession(`${minted.token}x`, secret, now, 'http://plan.localtest.me:8080'),
    ).toThrow(/signature/);
  });
});
