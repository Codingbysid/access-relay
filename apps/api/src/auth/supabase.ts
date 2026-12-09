import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import type { AppConfig } from '../config.js';
import { ApiError } from '../errors.js';

export type StaffIdentity = {
  subject: string;
  email?: string;
  role?: string;
};

type Verifier = (token: string) => Promise<StaffIdentity>;

const jwksByUrl = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

export function createStaffVerifier(config: AppConfig): Verifier {
  const jwksUrl = `${config.supabaseUrl}/auth/v1/.well-known/jwks.json`;
  let jwks = jwksByUrl.get(jwksUrl);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(jwksUrl));
    jwksByUrl.set(jwksUrl, jwks);
  }
  const verifyKey = jwks;

  return async (token: string): Promise<StaffIdentity> => {
    if (!token || token === config.supabaseSecretKey || token.startsWith('sb_secret_')) {
      throw new ApiError('UNAUTHORIZED', 'Staff session required.', 401);
    }
    if (token === config.supabasePublishableKey || token.startsWith('sb_publishable_')) {
      throw new ApiError('UNAUTHORIZED', 'Staff session required.', 401);
    }

    if (config.allowTestAuth && token.startsWith('test:')) {
      const subject = token.slice('test:'.length).trim();
      if (!subject) throw new ApiError('UNAUTHORIZED', 'Staff session required.', 401);
      return { subject, role: 'authenticated' };
    }

    let payload: JWTPayload;
    try {
      const verified = await jwtVerify(token, verifyKey, {
        issuer: config.supabaseJwtIssuer,
        audience: config.supabaseJwtAudience,
      });
      payload = verified.payload;
    } catch {
      throw new ApiError('UNAUTHORIZED', 'Staff session required.', 401);
    }

    const role = typeof payload.role === 'string' ? payload.role : undefined;
    if (role === 'service_role') {
      throw new ApiError('UNAUTHORIZED', 'Staff session required.', 401);
    }
    const subject = typeof payload.sub === 'string' ? payload.sub : '';
    if (!subject) throw new ApiError('UNAUTHORIZED', 'Staff session required.', 401);

    return {
      subject,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      role,
    };
  };
}

export function bearerToken(header: string | undefined): string | undefined {
  if (!header) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim();
}
