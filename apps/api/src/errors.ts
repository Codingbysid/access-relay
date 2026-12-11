export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'PRECONDITION_REQUIRED'
  | 'PRECONDITION_FAILED'
  | 'REVISION_CONFLICT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'VALIDATION_FAILED'
  | 'BAD_REQUEST'
  | 'CONFLICT'
  | 'NOT_IMPLEMENTED'
  | 'INTERNAL_ERROR'
  | 'DEPENDENCY_UNAVAILABLE'
  | 'RATE_LIMITED'
  /**
   * A required third-party provider (e.g. GOOGLE_PLACES_API_KEY) is not
   * configured in this deployment. HTTP 503 — the server is functionally up
   * but the specific capability is unavailable until the operator adds the key.
   */
  | 'PROVIDER_NOT_CONFIGURED'
  | 'PLACES_DISABLED'
  | 'PLACES_QUOTA_EXCEEDED';

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, statusCode: number, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export function errorEnvelope(code: ErrorCode, message: string, requestId: string) {
  return {
    error: {
      code,
      message,
      requestId,
    },
  };
}
