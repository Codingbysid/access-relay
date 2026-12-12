import { API_BASE_URL } from './config.js';

export type FundedSession = {
  token: string;
  sessionId: string;
  expiresAt: string;
  maxRuns: number;
  maxConcurrent: number;
  inferenceBaseUrl: string;
  aiEnabled: boolean;
  allowedModels: string[];
};

export async function mintFundedSession(signal?: AbortSignal): Promise<FundedSession> {
  const response = await fetch(`${API_BASE_URL}/api/v1/demo/session`, {
    method: 'POST',
    headers: { Accept: 'application/json' },
    signal,
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Funded session mint failed (${response.status}): ${text}`);
  }
  return (await response.json()) as FundedSession;
}

let sharedSession: { session: FundedSession; mintedAt: number } | null = null;
let sharedSessionPending: Promise<FundedSession> | null = null;

/**
 * One funded session per page load, shared by the agent graph and venue research
 * so per-session run limits are counted once. Re-minted shortly before expiry.
 */
export async function getSharedFundedSession(signal?: AbortSignal): Promise<FundedSession> {
  if (sharedSession) {
    const expires = Date.parse(sharedSession.session.expiresAt);
    if (!Number.isFinite(expires) || expires - 60_000 > Date.now()) return sharedSession.session;
    sharedSession = null;
  }
  if (!sharedSessionPending) {
    sharedSessionPending = mintFundedSession(signal)
      .then((session) => {
        sharedSession = { session, mintedAt: Date.now() };
        return session;
      })
      .finally(() => {
        sharedSessionPending = null;
      });
  }
  return sharedSessionPending;
}

export function resetSharedFundedSessionForTests(): void {
  sharedSession = null;
  sharedSessionPending = null;
}

/** Live smoke against the Fastify gateway (no :8790 BYOK proxy). */
export async function fundedChatSmoke(input: {
  session: FundedSession;
  runId: string;
  model?: string;
  prompt?: string;
  signal?: AbortSignal;
}): Promise<{ status: number; body: string; streamed: boolean }> {
  const model = input.model || input.session.allowedModels[0] || 'gemini-2.5-flash';
  const response = await fetch(`${API_BASE_URL}/api/v1/inference/v1/chat/completions`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.session.token}`,
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
      'X-AccessRelay-Run-Id': input.runId,
    },
    body: JSON.stringify({
      model,
      stream: true,
      messages: [
        {
          role: 'user',
          content: input.prompt || 'Reply with exactly: funded-gateway-ok',
        },
      ],
      max_tokens: 64,
    }),
    signal: input.signal,
  });
  const body = await response.text();
  return { status: response.status, body, streamed: body.includes('data:') };
}
