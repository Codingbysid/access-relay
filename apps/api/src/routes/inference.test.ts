import { describe, expect, it } from 'vitest';
import { createSlidingWindowLimiter, createSseUsageParser } from './inference.js';

describe('createSseUsageParser', () => {
  it('parses usage across split TCP chunks', () => {
    const encoder = new TextEncoder();
    const parser = createSseUsageParser();

    expect(parser.push(encoder.encode('data: {"id":"1","choices":[]}\n\n'))).toBeNull();
    expect(
      parser.push(encoder.encode('data: {"id":"2","usage":{"prompt_tokens":10,"comp')),
    ).toBeNull();
    expect(parser.push(encoder.encode('letion_tokens":7}}\n\ndata: [DONE]\n'))).toBe(17);
    expect(parser.finish()).toBe(17);
  });

  it('handles trailing line without trailing newline on finish', () => {
    const encoder = new TextEncoder();
    const parser = createSseUsageParser();

    parser.push(encoder.encode('data: {"usage":{"total_tokens":42}}'));
    expect(parser.finish()).toBe(42);
  });
});

describe('createSlidingWindowLimiter', () => {
  it('blocks requests above max within window and allows after window expires', () => {
    const check = createSlidingWindowLimiter(2, 60_000);
    expect(check('1.2.3.4', 1_000)).toEqual({ allowed: true });
    expect(check('1.2.3.4', 2_000)).toEqual({ allowed: true });

    const blocked = check('1.2.3.4', 3_000);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSec).toBe(58);
    }

    // Different IP is independent
    expect(check('5.6.7.8', 3_000)).toEqual({ allowed: true });

    // Window slides past first request (1_000 + 60_000 = 61_000)
    expect(check('1.2.3.4', 61_001)).toEqual({ allowed: true });
  });
});
