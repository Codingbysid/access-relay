import { describe, expect, it } from 'vitest';
import { sanitizeTraceEvent } from './sanitize.js';

describe('sanitizeTraceEvent', () => {
  it('redacts sensitive keys case-insensitively in nested objects and arrays', () => {
    const input = {
      type: 'bridge_call',
      headers: {
        Authorization: 'Bearer secret-token',
        'X-API-Key': 'x-api-key-val',
        Cookie: 'session=abc',
        Accept: 'application/json',
      },
      nested: [
        {
          API_KEY: 'upper',
          ApiKey: 'camel',
          Secret: 's3cr3t',
          Password: 'pw',
          Token: 'tok',
          RequirementProfile: { wheelchair: true },
          PrivatePlannerState: { notes: 'private' },
          venueId: 'museum-demo',
        },
      ],
    };

    const sanitized = sanitizeTraceEvent(input) as Record<string, unknown>;
    expect(sanitized.type).toBe('bridge_call');
    expect(sanitized.headers).toEqual({
      Authorization: '[redacted]',
      'X-API-Key': '[redacted]',
      Cookie: '[redacted]',
      Accept: 'application/json',
    });
    expect(sanitized.nested).toEqual([
      {
        API_KEY: '[redacted]',
        ApiKey: '[redacted]',
        Secret: '[redacted]',
        Password: '[redacted]',
        Token: '[redacted]',
        RequirementProfile: '[redacted]',
        PrivatePlannerState: '[redacted]',
        venueId: 'museum-demo',
      },
    ]);
  });
});
