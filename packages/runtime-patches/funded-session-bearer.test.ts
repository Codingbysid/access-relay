import { describe, expect, it } from 'vitest';

/** Mirrors AccessRelay patch 0003 gate: Bearer only for funded inference base. */
function isFundedInferenceBase(baseUrl: string): boolean {
  try {
    const path = new URL(baseUrl).pathname.replace(/\/$/, '');
    return path.endsWith('/api/v1/inference/v1');
  } catch {
    return false;
  }
}

function authorizationHeader(input: {
  publisherFunded: boolean;
  baseUrl: string;
  apiKey: string;
  fundedSessionToken: string;
}): Record<string, string> {
  if (input.publisherFunded && isFundedInferenceBase(input.baseUrl) && input.fundedSessionToken) {
    return { Authorization: `Bearer ${input.fundedSessionToken}` };
  }
  if (!input.publisherFunded && input.apiKey) {
    return { Authorization: `Bearer ${input.apiKey}` };
  }
  return {};
}

describe('funded session bearer injection (patch 0003)', () => {
  const session = 'sess.token.example';

  it('attaches Bearer only to /api/v1/inference/v1', () => {
    expect(
      authorizationHeader({
        publisherFunded: true,
        baseUrl: 'http://127.0.0.1:8787/api/v1/inference/v1',
        apiKey: '',
        fundedSessionToken: session,
      }),
    ).toEqual({ Authorization: `Bearer ${session}` });
  });

  it('never attaches session Bearer to peer venue origins', () => {
    for (const baseUrl of [
      'http://localhost:8081',
      'http://127.0.0.1:8082',
      'https://museum.example',
      'http://127.0.0.1:8787/api/v1/venues/museum-demo/snapshot',
    ]) {
      expect(
        authorizationHeader({
          publisherFunded: true,
          baseUrl,
          apiKey: '',
          fundedSessionToken: session,
        }),
      ).toEqual({});
    }
  });
});
