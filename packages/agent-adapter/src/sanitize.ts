const REDACT_KEYS = new Set([
  'authorization',
  'cookie',
  'key',
  'apikey',
  'api_key',
  'x-api-key',
  'token',
  'secret',
  'password',
  'prompt',
  'requirements',
  'requirementprofile',
  'privateplannerstate',
]);

/** Redact secrets and private planner fields from adapter/runtime events. */
export function sanitizeTraceEvent(event: unknown): unknown {
  return walk(event);
}

function walk(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(walk);
  if (!value || typeof value !== 'object') return value;
  const out: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (REDACT_KEYS.has(key.toLowerCase())) {
      out[key] = '[redacted]';
      continue;
    }
    out[key] = walk(child);
  }
  return out;
}
