/**
 * Thin client for the venue research API.
 * Sends only public venue identifiers/URLs — NEVER personal requirements.
 *
 * Also exports a helper that converts the API response to a VenueEvidenceRecord
 * so that evaluateEvidence can operate on it in the browser.
 */
import type {
  EvidenceClaim,
  EvidenceProperty,
  VenueEvidenceRecord,
  WebFallbackResult,
  WebsiteFetchStatus,
} from '@accessrelay/contracts';
import { EVIDENCE_PROPERTIES } from '@accessrelay/contracts';
import { API_BASE_URL } from './config.js';

// ── API response types ────────────────────────────────────────────────────────

export type ResearchClaimDraft = {
  property: string;
  value: string | number | boolean | null;
  unit?: string | null;
  state: 'known' | 'unknown';
  supportingQuote: string;
  sourceUrl: string;
  observedOrPublishedAt: string | null;
  appliesFrom?: string | null;
  appliesUntil?: string | null;
  extractionMethod?: 'gemini_grounded' | 'heuristic_fallback';
};

export type ResearchExtractionMode =
  | 'gemini_grounded'
  | 'mixed'
  | 'heuristic_fallback'
  | 'ai_disabled'
  | 'none';

export type ResearchApiResult = {
  schemaVersion: string;
  officialWebsiteUrl: string;
  pagesFetched: Array<{ url: string; retrievedAt: string }>;
  claims: ResearchClaimDraft[];
  contactEmail: string | null;
  contactPageUrl: string | null;
  extractionMode: ResearchExtractionMode;
  extractionSummary?: { geminiClaims: number; heuristicClaims: number };
  warnings: string[];
  emailDomainMatchesWebsite?: boolean | null;
  /** Absent (older servers) means `ok`. Not `ok` means the website could not be read. */
  fetchStatus?: WebsiteFetchStatus;
  /** Optional Tier-2 third-party Google Search grounding fallback results. */
  webFallback?: WebFallbackResult | null;
  retrievedAt?: string;
};

export type ResearchOk = { ok: true; result: ResearchApiResult };
export type ResearchErr = { ok: false; error: string; code: string };
export type ResearchResponse = ResearchOk | ResearchErr;

// ── API fetch helper ──────────────────────────────────────────────────────────

export async function researchVenueFacts(
  input: {
    officialWebsiteUrl: string;
    placeId?: string;
    venueName?: string;
    visitDate?: string;
  },
  signal?: AbortSignal,
  funded?: { token: string; runId: string } | null,
): Promise<ResearchResponse> {
  // Privacy guard: never send anything resembling personal requirements.
  const payload: Record<string, string | undefined> = {
    officialWebsiteUrl: input.officialWebsiteUrl,
    placeId: input.placeId,
    venueName: input.venueName,
    visitDate: input.visitDate,
  };

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/research/venue-facts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        // Funded session only gates server-side extraction quota; it carries no personal data.
        ...(funded ? { Authorization: `Bearer ${funded.token}`, 'X-AccessRelay-Run-Id': funded.runId } : {}),
      },
      body: JSON.stringify(payload),
      signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, error: 'Request cancelled.', code: 'ABORTED' };
    }
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      code: 'NETWORK_ERROR',
    };
  }

  const raw: unknown = await response.json().catch(() => null);
  if (!raw || typeof raw !== 'object') {
    return {
      ok: false,
      error: `HTTP ${response.status}: invalid response body`,
      code: 'INVALID_RESPONSE',
    };
  }
  const data = raw as Record<string, unknown>;

  if (!response.ok) {
    const error =
      typeof data['message'] === 'string' ? data['message'] : `HTTP ${response.status}`;
    const code = typeof data['error'] === 'string' ? data['error'] : 'API_ERROR';
    return { ok: false, error, code };
  }

  return { ok: true, result: data as unknown as ResearchApiResult };
}

// ── Conversion helper: ResearchApiResult → VenueEvidenceRecord ────────────────

const VALID_EVIDENCE_PROPS = new Set<string>(EVIDENCE_PROPERTIES);

function mapClaimDraft(
  draft: ResearchClaimDraft,
  venueId: string,
  branchName: string,
  retrievedAt: string,
): EvidenceClaim | null {
  if (!VALID_EVIDENCE_PROPS.has(draft.property)) return null;
  const verificationState: EvidenceClaim['verificationState'] =
    draft.state === 'known' && draft.supportingQuote.trim().length > 0
      ? 'grounded_quote'
      : 'unverified';

  return {
    venueId,
    branchName,
    property: draft.property as EvidenceProperty,
    value: draft.value,
    unit: draft.unit ?? null,
    state: draft.state,
    sourceUrl: draft.sourceUrl,
    sourceType: 'official_website',
    supportingQuote: draft.supportingQuote,
    retrievedAt,
    observedOrPublishedAt: draft.observedOrPublishedAt,
    appliesFrom: draft.appliesFrom ?? null,
    appliesUntil: draft.appliesUntil ?? null,
    verificationState,
    ...(draft.extractionMethod ? { extractionMethod: draft.extractionMethod } : {}),
  };
}

/**
 * Convert a ResearchApiResult to a VenueEvidenceRecord so that evaluateEvidence
 * can operate on it. Only claims with valid EvidenceProperty values are included.
 */
export function buildEvidenceRecord(
  stop: {
    id: string;
    placeId?: string;
    label: string;
    address?: string;
    officialWebsiteUrl?: string;
  },
  result: ResearchApiResult,
): VenueEvidenceRecord {
  const retrievedAt =
    result.pagesFetched[0]?.retrievedAt ?? result.retrievedAt ?? new Date().toISOString();
  const venueId = stop.placeId ?? stop.id;

  const claims: EvidenceClaim[] = result.claims
    .map((draft) => mapClaimDraft(draft, venueId, stop.label, retrievedAt))
    .filter((c): c is EvidenceClaim => c !== null);

  return {
    schemaVersion: '1.0',
    venueId: stop.placeId ?? undefined,
    placeId: stop.placeId ?? undefined,
    displayName: stop.label,
    formattedAddress: stop.address ?? '',
    websiteUri: stop.officialWebsiteUrl ?? undefined,
    claims,
    ...(result.fetchStatus && result.fetchStatus !== 'ok' ? { fetchStatus: result.fetchStatus } : {}),
    retrievedAt,
  };
}
