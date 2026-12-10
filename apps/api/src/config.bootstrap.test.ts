import { describe, expect, it } from 'vitest';
import { BOOTSTRAP_PUBLIC_ORIGIN, assertProductionConfig, loadConfig } from './config.js';

function baseEnv(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://u:p@db.example.supabase.co:5432/postgres',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_PUBLISHABLE_KEY: 'pub',
    SUPABASE_SECRET_KEY: 'sec',
    SUPABASE_JWT_ISSUER: 'https://example.supabase.co/auth/v1',
    LLM_ROUTER_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai',
    LLM_ROUTER_API_KEY: 'key',
    LLM_ALLOWED_MODELS: 'gemini-2.5-flash',
    SESSION_SIGNING_SECRET: 'x'.repeat(32),
    ALLOW_TEST_AUTH: 'false',
    ...overrides,
  };
}

describe('PUBLIC_ORIGINS_BOOTSTRAP', () => {
  it('boots production without real Vercel domains', () => {
    const config = loadConfig(
      baseEnv({
        PUBLIC_ORIGINS_BOOTSTRAP: 'true',
      }),
    );
    expect(config.publicOriginsBootstrap).toBe(true);
    expect(config.publicCoordinatorOrigin).toBe(BOOTSTRAP_PUBLIC_ORIGIN);
    expect(config.publicMuseumOrigin).toBe(BOOTSTRAP_PUBLIC_ORIGIN);
    expect(config.publicCafesOrigin).toBe(BOOTSTRAP_PUBLIC_ORIGIN);
    expect(() => assertProductionConfig(config)).not.toThrow();
  });

  it('still rejects localhost origins when bootstrap is off', () => {
    expect(() =>
      loadConfig(
        baseEnv({
          PUBLIC_COORDINATOR_ORIGIN: 'http://localhost:8080',
          PUBLIC_MUSEUM_ORIGIN: 'http://localhost:8081',
          PUBLIC_CAFES_ORIGIN: 'http://localhost:8082',
        }),
      ),
    ).toThrow(/https/);
  });
});
