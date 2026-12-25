import type { FastifyRequest } from 'fastify';

/** Extract a Bearer token from a request. Non-string or empty headers yield null. */
export function requestBearerToken(request: FastifyRequest): string | null {
  const header = request.headers.authorization;
  if (typeof header !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}
