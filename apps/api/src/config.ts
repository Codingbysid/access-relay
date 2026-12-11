import { config as loadDotenv } from 'dotenv';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
loadDotenv({ path: resolve(root, '.env') });

/** Placeholder HTTPS origins used only when PUBLIC_ORIGINS_BOOTSTRAP=true (before Vercel). */
export const BOOTSTRAP_PUBLIC_ORIGIN = 'https://pending.accessrelay.dev';

export type AppConfig = {
  databaseUrl: string;
  supabaseUrl: string;
  supabasePublishableKey: string;
  supabaseSecretKey: string;
  supabaseJwtIssuer: string;
  supabaseJwtAudience: string;
  publicCoordinatorOrigin: string;
  publicMuseumOrigin: string;
  publicCafesOrigin: string;
  publicOriginsBootstrap: boolean;
  allowTestAuth: boolean;
  port: number;
  host: string;
  nodeEnv: string;
  aiEnabled: boolean;
  llmRouterBaseUrl: string;
  llmRouterApiKey: string;
  llmAllowedModels: string[];
  aiGlobalDailyTokenLimit: number;
  sessionSigningSecret: string;
  inferenceMaxRunsPerSession: number;
  inferenceMaxConcurrentPerSession: number;
  inferenceMaxRequestBytes: number;
  inferenceMaxOutputTokens: number;
  inferenceDefaultReserveTokens: number;
  inferenceMaxCallsPerRun: number;
  inferenceMaxTokensPerRun: number;
  demoSessionRateLimitMax: number;
  demoSessionRateLimitWindowMs: number;
  /** Optional. When present, enables POST /api/v1/places/search and GET /api/v1/places/:placeId. */
  googlePlacesApiKey: string | null;
  /** Kill switch. When false, Places routes return 503 PLACES_DISABLED and never call Google. */
  placesEnabled: boolean;
  placesDailyLimit: number;
  placesMonthlyLimit: number;
  placesIpLimit: number;
  placesIpWindowMs: number;
};

function required(name: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable ${name}.`);
  return value;
}

function optional(name: string, fallback: string, env: NodeJS.ProcessEnv = process.env): string {
  const value = env[name]?.trim();
  return value && value.length > 0 ? value : fallback;
}

function optionalInt(name: string, fallback: number, env: NodeJS.ProcessEnv = process.env): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a non-negative number.`);
  }
  return value;
}

function parseBool(name: string, fallback: boolean, env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[name]?.trim().toLowerCase();
  if (!raw) return fallback;
  if (raw === 'true' || raw === '1' || raw === 'yes') return true;
  if (raw === 'false' || raw === '0' || raw === 'no') return false;
  throw new Error(`${name} must be true or false.`);
}

function isLocalOrExampleOrigin(origin: string): boolean {
  return /localhost|127\.0\.0\.1|\.example\b/i.test(origin);
}

/**
 * Resolve public browser origins. With PUBLIC_ORIGINS_BOOTSTRAP=true, missing or
 * local/dev defaults become a stable HTTPS placeholder so Cloud Run can boot
 * before Vercel domains exist. Replace with real https://*.vercel.app (or custom)
 * origins after frontends are deployed.
 */
function resolvePublicOrigin(
  name: 'PUBLIC_COORDINATOR_ORIGIN' | 'PUBLIC_MUSEUM_ORIGIN' | 'PUBLIC_CAFES_ORIGIN',
  fallback: string,
  bootstrap: boolean,
  env: NodeJS.ProcessEnv,
): string {
  const raw = optional(name, fallback, env).replace(/\/$/, '');
  if (bootstrap && (!raw || isLocalOrExampleOrigin(raw) || !raw.startsWith('https://'))) {
    return BOOTSTRAP_PUBLIC_ORIGIN;
  }
  return raw;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = optional('NODE_ENV', 'development', env);
  const allowTestAuth = env.ALLOW_TEST_AUTH === 'true';
  if (allowTestAuth && nodeEnv === 'production') {
    throw new Error(
      'ALLOW_TEST_AUTH cannot be enabled when NODE_ENV=production. Set ALLOW_TEST_AUTH=false on Cloud Run.',
    );
  }

  const publicOriginsBootstrap = parseBool('PUBLIC_ORIGINS_BOOTSTRAP', false, env);
  const llmAllowedModels = optional('LLM_ALLOWED_MODELS', 'gemini-2.5-flash', env)
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  const config: AppConfig = {
    databaseUrl: required('DATABASE_URL', env),
    supabaseUrl: required('SUPABASE_URL', env).replace(/\/$/, ''),
    supabasePublishableKey: required('SUPABASE_PUBLISHABLE_KEY', env),
    supabaseSecretKey: required('SUPABASE_SECRET_KEY', env),
    supabaseJwtIssuer: required('SUPABASE_JWT_ISSUER', env),
    supabaseJwtAudience: optional('SUPABASE_JWT_AUDIENCE', 'authenticated', env),
    publicCoordinatorOrigin: resolvePublicOrigin(
      'PUBLIC_COORDINATOR_ORIGIN',
      'http://plan.localhost',
      publicOriginsBootstrap,
      env,
    ),
    publicMuseumOrigin: resolvePublicOrigin(
      'PUBLIC_MUSEUM_ORIGIN',
      'http://museum.localhost',
      publicOriginsBootstrap,
      env,
    ),
    publicCafesOrigin: resolvePublicOrigin(
      'PUBLIC_CAFES_ORIGIN',
      'http://cafes.localhost',
      publicOriginsBootstrap,
      env,
    ),
    publicOriginsBootstrap,
    allowTestAuth,
    port: Number(env.PORT ?? '8787'),
    host: optional('HOST', '127.0.0.1', env),
    nodeEnv,
    aiEnabled: parseBool('AI_ENABLED', false, env),
    llmRouterBaseUrl: optional('LLM_ROUTER_BASE_URL', '', env).replace(/\/$/, ''),
    llmRouterApiKey: optional('LLM_ROUTER_API_KEY', '', env),
    llmAllowedModels,
    aiGlobalDailyTokenLimit: optionalInt('AI_GLOBAL_DAILY_TOKEN_LIMIT', 250_000, env),
    sessionSigningSecret: optional('SESSION_SIGNING_SECRET', '', env),
    inferenceMaxRunsPerSession: optionalInt('INFERENCE_MAX_RUNS_PER_SESSION', 3, env),
    inferenceMaxConcurrentPerSession: optionalInt('INFERENCE_MAX_CONCURRENT_PER_SESSION', 2, env),
    inferenceMaxRequestBytes: optionalInt('INFERENCE_MAX_REQUEST_BYTES', 64 * 1024, env),
    inferenceMaxOutputTokens: optionalInt('INFERENCE_MAX_OUTPUT_TOKENS', 2048, env),
    inferenceDefaultReserveTokens: optionalInt('INFERENCE_DEFAULT_RESERVE_TOKENS', 4_000, env),
    inferenceMaxCallsPerRun: optionalInt('INFERENCE_MAX_CALLS_PER_RUN', 12, env),
    inferenceMaxTokensPerRun: optionalInt('INFERENCE_MAX_TOKENS_PER_RUN', 12_000, env),
    demoSessionRateLimitMax: optionalInt('DEMO_SESSION_RATE_LIMIT_MAX', 10, env),
    demoSessionRateLimitWindowMs: optionalInt('DEMO_SESSION_RATE_LIMIT_WINDOW_MS', 60_000, env),
    googlePlacesApiKey: env.GOOGLE_PLACES_API_KEY?.trim() || null,
    placesEnabled: parseBool('PLACES_ENABLED', true, env),
    placesDailyLimit: optionalInt('PLACES_DAILY_LIMIT', 60, env),
    placesMonthlyLimit: optionalInt('PLACES_MONTHLY_LIMIT', 800, env),
    placesIpLimit: optionalInt('PLACES_IP_LIMIT', 15, env),
    placesIpWindowMs: optionalInt('PLACES_IP_WINDOW_MS', 10 * 60 * 1000, env),
  };

  if (nodeEnv === 'production') {
    assertProductionConfig(config);
  }

  return config;
}

/** Fail-fast production gates for secrets, mock auth, and localhost/.example origins. */
export function assertProductionConfig(config: AppConfig): void {
  const missing: string[] = [];
  if (!config.sessionSigningSecret || config.sessionSigningSecret.length < 32) {
    missing.push('SESSION_SIGNING_SECRET (>=32 chars)');
  }
  if (!config.llmRouterBaseUrl) missing.push('LLM_ROUTER_BASE_URL');
  if (!config.llmRouterApiKey) missing.push('LLM_ROUTER_API_KEY');
  if (config.llmAllowedModels.length === 0) missing.push('LLM_ALLOWED_MODELS');
  if (missing.length) {
    throw new Error(`Production config missing required funded-inference settings: ${missing.join(', ')}.`);
  }
  if (config.allowTestAuth) {
    throw new Error('ALLOW_TEST_AUTH cannot be enabled in production.');
  }

  for (const [name, origin] of [
    ['PUBLIC_COORDINATOR_ORIGIN', config.publicCoordinatorOrigin],
    ['PUBLIC_MUSEUM_ORIGIN', config.publicMuseumOrigin],
    ['PUBLIC_CAFES_ORIGIN', config.publicCafesOrigin],
  ] as const) {
    if (!origin.startsWith('https://')) {
      throw new Error(`${name} must be https in production (got ${origin}).`);
    }
    if (!config.publicOriginsBootstrap && isLocalOrExampleOrigin(origin)) {
      throw new Error(`${name} must not use localhost or .example hosts in production.`);
    }
  }

  if (/localhost|127\.0\.0\.1|\.example\b/i.test(config.llmRouterBaseUrl)) {
    throw new Error('LLM_ROUTER_BASE_URL must not use localhost or .example hosts in production.');
  }
}

export function isProductionDatabaseUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (lower.includes('localhost') || lower.includes('127.0.0.1')) return false;
  if (lower.includes('accessrelay_dev') || lower.includes('accessrelay_test')) return false;
  if (lower.includes('supabase.co') || lower.includes('neon.tech') || lower.includes('amazonaws.com')) {
    return true;
  }
  return !(lower.includes('.local') || lower.includes('host.docker.internal'));
}
