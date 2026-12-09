const REDACT_KEYS = new Set([
  'authorization',
  'cookie',
  'key',
  'apiKey',
  'api_key',
  'token',
  'prompt',
  'messages',
  'requirements',
  'requirementProfile',
  'privatePlannerState',
  'LLM_ROUTER_API_KEY',
  'SESSION_SIGNING_SECRET',
  'SUPABASE_SECRET_KEY',
]);

/** Redact secrets, prompts, and private planner fields before logging or export. */
export function redactForLog(value: unknown): unknown {
  return walk(value);
}

function walk(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(walk);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (REDACT_KEYS.has(key) || /secret|password|apikey|authorization/i.test(key)) {
      out[key] = '[redacted]';
      continue;
    }
    out[key] = walk(child);
  }
  return out;
}
