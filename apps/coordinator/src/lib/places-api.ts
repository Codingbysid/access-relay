/**
 * Thin client for the Places search and details API.
 * Sends only venue search text / place ID — no personal requirements.
 */
import { API_BASE_URL } from './config.js';

export type PlaceAccessibilityOptions = {
  wheelchairAccessibleParking: boolean | null;
  wheelchairAccessibleEntrance: boolean | null;
  wheelchairAccessibleRestroom: boolean | null;
  wheelchairAccessibleSeating: boolean | null;
};

export type PlaceResult = {
  placeId: string;
  displayName: string | null;
  formattedAddress: string | null;
  websiteUri: string | null;
  googleMapsUri: string | null;
  regularOpeningHours: { weekdayDescriptions?: string[] } | null;
  utcOffsetMinutes: number | null;
  accessibilityOptions: PlaceAccessibilityOptions | null;
};

export type PlacesAttribution = {
  provider: string;
  termsOfServiceUrl: string;
  note: string;
};

export type PlacesSearchOk = {
  ok: true;
  places: PlaceResult[];
  attribution: PlacesAttribution;
};

export type PlacesSearchErr = {
  ok: false;
  error: string;
  code: string;
};

export type PlacesSearchResponse = PlacesSearchOk | PlacesSearchErr;

export type PlaceDetailsOk = {
  ok: true;
  place: PlaceResult;
  attribution: PlacesAttribution;
};

export type PlaceDetailsResponse = PlaceDetailsOk | PlacesSearchErr;

function coercePlaceResult(raw: unknown): PlaceResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (typeof p['placeId'] !== 'string') return null;
  const rawHours = p['regularOpeningHours'];
  const regularOpeningHours =
    rawHours && typeof rawHours === 'object'
      ? {
          weekdayDescriptions: Array.isArray((rawHours as Record<string, unknown>)['weekdayDescriptions'])
            ? ((rawHours as Record<string, unknown>)['weekdayDescriptions'] as unknown[]).filter(
                (v): v is string => typeof v === 'string',
              )
            : undefined,
        }
      : null;

  return {
    placeId: p['placeId'],
    displayName: typeof p['displayName'] === 'string' ? p['displayName'] : null,
    formattedAddress: typeof p['formattedAddress'] === 'string' ? p['formattedAddress'] : null,
    websiteUri: typeof p['websiteUri'] === 'string' ? p['websiteUri'] : null,
    googleMapsUri: typeof p['googleMapsUri'] === 'string' ? p['googleMapsUri'] : null,
    regularOpeningHours,
    utcOffsetMinutes: typeof p['utcOffsetMinutes'] === 'number' ? p['utcOffsetMinutes'] : null,
    accessibilityOptions:
      p['accessibilityOptions'] && typeof p['accessibilityOptions'] === 'object'
        ? (p['accessibilityOptions'] as PlaceAccessibilityOptions)
        : null,
  };
}

function parseErrorPayload(status: number, data: Record<string, unknown>): PlacesSearchErr {
  const nested =
    data['error'] && typeof data['error'] === 'object'
      ? (data['error'] as Record<string, unknown>)
      : null;
  const error =
    (nested && typeof nested['message'] === 'string' && nested['message']) ||
    (typeof data['message'] === 'string' ? data['message'] : `HTTP ${status}`);
  const code =
    (nested && typeof nested['code'] === 'string' && nested['code']) ||
    (typeof data['error'] === 'string' ? data['error'] : '') ||
    (status === 503 ? 'PROVIDER_NOT_CONFIGURED' : 'API_ERROR');
  return { ok: false, error, code };
}

function parseAttribution(rawAttr: unknown): PlacesAttribution {
  return rawAttr && typeof rawAttr === 'object'
    ? (rawAttr as PlacesAttribution)
    : { provider: 'Unknown', termsOfServiceUrl: '', note: '' };
}

export async function searchPlaces(
  query: string,
  signal?: AbortSignal,
): Promise<PlacesSearchResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/places/search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, maxResults: 8 }),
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
    return { ok: false, error: `HTTP ${response.status}: invalid response body`, code: 'INVALID_RESPONSE' };
  }
  const data = raw as Record<string, unknown>;

  if (!response.ok) {
    return parseErrorPayload(response.status, data);
  }

  const rawPlaces = Array.isArray(data['places']) ? data['places'] : [];
  const places = (rawPlaces as unknown[])
    .map(coercePlaceResult)
    .filter((p): p is PlaceResult => p !== null);

  return { ok: true, places, attribution: parseAttribution(data['attribution']) };
}

export async function getPlaceDetails(
  placeId: string,
  signal?: AbortSignal,
): Promise<PlaceDetailsResponse> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/v1/places/${encodeURIComponent(placeId)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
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
    return { ok: false, error: `HTTP ${response.status}: invalid response body`, code: 'INVALID_RESPONSE' };
  }
  const data = raw as Record<string, unknown>;

  if (!response.ok) {
    return parseErrorPayload(response.status, data);
  }

  const place = coercePlaceResult(data['place']);
  if (!place) {
    return { ok: false, error: 'Place details response missing place object.', code: 'INVALID_RESPONSE' };
  }

  return { ok: true, place, attribution: parseAttribution(data['attribution']) };
}
