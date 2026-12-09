import { createHmac, timingSafeEqual } from 'node:crypto';
import { ApiError } from '../errors.js';

export type FundedSessionClaims = {
  sid: string;
  origin: string;
  iat: number;
  exp: number;
  maxRuns: number;
  maxConcurrent: number;
};

export type MintedSession = {
  token: string;
  sessionId: string;
  expiresAt: string;
  maxRuns: number;
  maxConcurrent: number;
  inferenceBaseUrl: string;
};

const SESSION_TTL_SECONDS = 30 * 60;

export function mintFundedSession(input: {
  origin: string;
  secret: string;
  now: Date;
  maxRuns: number;
  maxConcurrent: number;
  inferenceBaseUrl: string;
  sessionId?: string;
}): MintedSession {
  const iat = Math.floor(input.now.getTime() / 1000);
  const claims: FundedSessionClaims = {
    sid: input.sessionId ?? crypto.randomUUID(),
    origin: input.origin,
    iat,
    exp: iat + SESSION_TTL_SECONDS,
    maxRuns: input.maxRuns,
    maxConcurrent: input.maxConcurrent,
  };
  const token = signClaims(claims, input.secret);
  return {
    token,
    sessionId: claims.sid,
    expiresAt: new Date(claims.exp * 1000).toISOString(),
    maxRuns: claims.maxRuns,
    maxConcurrent: claims.maxConcurrent,
    inferenceBaseUrl: input.inferenceBaseUrl,
  };
}

export function verifyFundedSession(
  token: string,
  secret: string,
  now: Date,
  expectedOrigin?: string,
): FundedSessionClaims {
  const parts = token.split('.');
  if (parts.length !== 2) {
    throw new ApiError('UNAUTHORIZED', 'Invalid funded session token.', 401);
  }
  const [payloadB64, signature] = parts;
  if (!payloadB64 || !signature) {
    throw new ApiError('UNAUTHORIZED', 'Invalid funded session token.', 401);
  }
  const expected = signRaw(payloadB64, secret);
  if (!safeEqual(signature, expected)) {
    throw new ApiError('UNAUTHORIZED', 'Invalid funded session signature.', 401);
  }
  let claims: FundedSessionClaims;
  try {
    claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as FundedSessionClaims;
  } catch {
    throw new ApiError('UNAUTHORIZED', 'Invalid funded session payload.', 401);
  }
  if (
    typeof claims.sid !== 'string' ||
    typeof claims.origin !== 'string' ||
    typeof claims.iat !== 'number' ||
    typeof claims.exp !== 'number' ||
    typeof claims.maxRuns !== 'number' ||
    typeof claims.maxConcurrent !== 'number'
  ) {
    throw new ApiError('UNAUTHORIZED', 'Malformed funded session claims.', 401);
  }
  const nowSec = Math.floor(now.getTime() / 1000);
  if (claims.exp < nowSec) {
    throw new ApiError('UNAUTHORIZED', 'Funded session expired.', 401);
  }
  if (!expectedOrigin || !expectedOrigin.trim()) {
    throw new ApiError('FORBIDDEN', 'Origin header is required for funded inference.', 403);
  }
  if (claims.origin !== expectedOrigin) {
    throw new ApiError('FORBIDDEN', 'Funded session origin mismatch.', 403);
  }
  return claims;
}

function signClaims(claims: FundedSessionClaims, secret: string): string {
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  return `${payloadB64}.${signRaw(payloadB64, secret)}`;
}

function signRaw(payloadB64: string, secret: string): string {
  return createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
