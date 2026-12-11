/**
 * Google Places discovery routes.
 *
 * POST /api/v1/places/search  — text search via Google Places API (New)
 * GET  /api/v1/places/:placeId — place details via Google Places API (New)
 *
 * When GOOGLE_PLACES_API_KEY is not configured both routes return HTTP 503
 * with error code PROVIDER_NOT_CONFIGURED. HTTP 503 (not 501) is chosen
 * because the server is running and the endpoint exists; it is merely
 * unavailable until the operator supplies the key.
 *
 * All JSON from Google is treated as `unknown` and validated before mapping.
 * Google attribution metadata is included in every successful response as
 * required by the Google Maps Platform Terms of Service.
 */

import type { FastifyPluginAsync } from 'fastify';
import type { AppConfig } from '../config.js';
import type { Db } from '../db.js';
import { consumePlacesQuota } from '../domain/places-quota.js';
import { ApiError } from '../errors.js';

// ---------------------------------------------------------------------------
// Google Places API (New) constants
// ---------------------------------------------------------------------------

const PLACES_BASE = 'https://places.googleapis.com/v1/places';
const FETCH_TIMEOUT_MS = 10_000;

/** Pro-tier fields for text search. Enterprise fields are requested only on place details. */
const SEARCH_FIELDS = ['id', 'displayName', 'formattedAddress', 'location', 'types'] as const;

/** Enterprise fields plus identity, requested only when a visitor opens one place. */
const DETAIL_FIELD_MASK = [
  'id',
  'displayName',
  'formattedAddress',
  'location',
  'websiteUri',
  'googleMapsUri',
  'regularOpeningHours',
  'utcOffsetMinutes',
  'accessibilityOptions',
  'nationalPhoneNumber',
].join(',');

const SEARCH_FIELD_MASK = SEARCH_FIELDS.map((field) => `places.${field}`).join(',');

const SEARCH_CACHE_TTL_MS = 8 * 60 * 1000;
const searchCache = new Map<string, { expiresAt: number; places: MappedPlace[] }>();

/** Attribution required by the Google Maps Platform Terms of Service. */
const ATTRIBUTION = {
  provider: 'Google Places',
  termsOfServiceUrl: 'https://cloud.google.com/maps-platform/terms',
  note: 'You must display a "Powered by Google" attribution when showing these results.',
} as const;

// ---------------------------------------------------------------------------
// Raw Google Places API (New) shapes — all fields are `unknown` until checked
// ---------------------------------------------------------------------------

type RawPlace = Record<string, unknown>;

// ---------------------------------------------------------------------------
// Safe coercion helpers
// ---------------------------------------------------------------------------

function safeStr(v: unknown): string | null {
  return typeof v === 'string' && v.length > 0 ? v : null;
}

function safeNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function safeBool(v: unknown): boolean | null {
  return typeof v === 'boolean' ? v : null;
}

// ---------------------------------------------------------------------------
// Mapping helpers
// ---------------------------------------------------------------------------

function mapLocation(raw: unknown): { lat: number; lng: number } | null {
  if (!raw || typeof raw !== 'object') return null;
  const loc = raw as Record<string, unknown>;
  const lat = safeNum(loc['latitude']);
  const lng = safeNum(loc['longitude']);
  if (lat === null || lng === null) return null;
  return { lat, lng };
}

function mapAccessibilityOptions(raw: unknown): {
  wheelchairAccessibleParking: boolean | null;
  wheelchairAccessibleEntrance: boolean | null;
  wheelchairAccessibleRestroom: boolean | null;
  wheelchairAccessibleSeating: boolean | null;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const acc = raw as Record<string, unknown>;
  return {
    wheelchairAccessibleParking: safeBool(acc['wheelchairAccessibleParking']),
    wheelchairAccessibleEntrance: safeBool(acc['wheelchairAccessibleEntrance']),
    wheelchairAccessibleRestroom: safeBool(acc['wheelchairAccessibleRestroom']),
    wheelchairAccessibleSeating: safeBool(acc['wheelchairAccessibleSeating']),
  };
}

function mapOpeningHours(raw: unknown): {
  openNow: boolean | null;
  weekdayDescriptions: string[] | null;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const hours = raw as Record<string, unknown>;
  const openNow = safeBool(hours['openNow']);
  let weekdayDescriptions: string[] | null = null;
  if (Array.isArray(hours['weekdayDescriptions'])) {
    weekdayDescriptions = (hours['weekdayDescriptions'] as unknown[]).filter(
      (s): s is string => typeof s === 'string',
    );
  }
  return { openNow, weekdayDescriptions };
}

function mapDisplayName(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object') return safeStr(raw);
  // Google Places (New) returns displayName as { text: string, languageCode: string }
  const dn = raw as Record<string, unknown>;
  return safeStr(dn['text']);
}

export type MappedPlace = {
  placeId: string;
  displayName: string | null;
  formattedAddress: string | null;
  location: { lat: number; lng: number } | null;
  websiteUri: string | null;
  googleMapsUri: string | null;
  regularOpeningHours: { openNow: boolean | null; weekdayDescriptions: string[] | null } | null;
  utcOffsetMinutes: number | null;
  accessibilityOptions: {
    wheelchairAccessibleParking: boolean | null;
    wheelchairAccessibleEntrance: boolean | null;
    wheelchairAccessibleRestroom: boolean | null;
    wheelchairAccessibleSeating: boolean | null;
  } | null;
  nationalPhoneNumber: string | null;
};

/**
 * Map a single raw Google Places (New) place object to our canonical shape.
 * Returns null if `id` is missing (the only required field).
 */
export function mapRawPlace(raw: unknown): MappedPlace | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as RawPlace;
  const placeId = safeStr(p['id']);
  if (!placeId) return null;

  return {
    placeId,
    displayName: mapDisplayName(p['displayName']),
    formattedAddress: safeStr(p['formattedAddress']),
    location: mapLocation(p['location']),
    websiteUri: safeStr(p['websiteUri']),
    googleMapsUri: safeStr(p['googleMapsUri']),
    regularOpeningHours: mapOpeningHours(p['regularOpeningHours']),
    utcOffsetMinutes: safeNum(p['utcOffsetMinutes']),
    accessibilityOptions: mapAccessibilityOptions(p['accessibilityOptions']),
    nationalPhoneNumber: safeStr(p['nationalPhoneNumber']),
  };
}

// ---------------------------------------------------------------------------
// Google Places API fetch helpers
// ---------------------------------------------------------------------------

async function fetchPlaceDetails(apiKey: string, placeId: string): Promise<MappedPlace | null> {
  const url = `${PLACES_BASE}/${encodeURIComponent(placeId)}`;
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': DETAIL_FIELD_MASK,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    throw new ApiError(
      'DEPENDENCY_UNAVAILABLE',
      `Google Places request failed: ${String(err)}`,
      503,
    );
  }

  if (response.status === 404) return null;

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new ApiError(
      'DEPENDENCY_UNAVAILABLE',
      `Google Places returned ${response.status}: ${body.slice(0, 200)}`,
      502,
    );
  }

  const raw: unknown = await response.json().catch(() => null);
  return mapRawPlace(raw);
}

async function fetchPlacesSearch(
  apiKey: string,
  query: string,
  maxResultCount: number,
): Promise<MappedPlace[]> {
  let response: Response;
  try {
    response = await fetch(`${PLACES_BASE}:searchText`, {
      method: 'POST',
      headers: {
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': SEARCH_FIELD_MASK,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ textQuery: query, pageSize: maxResultCount }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (err) {
    throw new ApiError(
      'DEPENDENCY_UNAVAILABLE',
      `Google Places request failed: ${String(err)}`,
      503,
    );
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw new ApiError(
      'DEPENDENCY_UNAVAILABLE',
      `Google Places returned ${response.status}: ${body.slice(0, 200)}`,
      502,
    );
  }

  const raw: unknown = await response.json().catch(() => null);
  if (!raw || typeof raw !== 'object') return [];
  const data = raw as Record<string, unknown>;
  const rawPlaces = data['places'];
  if (!Array.isArray(rawPlaces)) return [];
  return (rawPlaces as unknown[]).flatMap((item) => {
    const mapped = mapRawPlace(item);
    return mapped ? [mapped] : [];
  });
}

// ---------------------------------------------------------------------------
// Route factory
// ---------------------------------------------------------------------------

function assertPlacesEnabled(config: AppConfig): void {
  if (!config.placesEnabled) {
    throw new ApiError(
      'PLACES_DISABLED',
      'Place search is turned off. You can still enter any venue official website directly.',
      503,
    );
  }
}

async function meterPlacesCall(config: AppConfig, db: Db, now: Date, clientIp: string): Promise<void> {
  await consumePlacesQuota({
    db,
    now,
    clientIp,
    limits: {
      dailyLimit: config.placesDailyLimit,
      monthlyLimit: config.placesMonthlyLimit,
      ipLimit: config.placesIpLimit,
      ipWindowMs: config.placesIpWindowMs,
    },
  });
}

export function placesRoutes(config: AppConfig, db: Db, now: () => Date = () => new Date()): FastifyPluginAsync {
  return async (app) => {
    /**
     * POST /api/v1/places/search
     *
     * Body: { query: string, maxResults?: number (1–20, default 5) }
     *
     * Returns the top matching places from Google Places (New) text search.
     * Always includes Google attribution metadata.
     */
    app.post('/places/search', async (request) => {
      assertPlacesEnabled(config);
      if (!config.googlePlacesApiKey) {
        throw new ApiError(
          'PROVIDER_NOT_CONFIGURED',
          'Google Places discovery is not available in this deployment (GOOGLE_PLACES_API_KEY not configured).',
          503,
        );
      }

      const body = (request.body ?? {}) as Record<string, unknown>;
      const query = typeof body['query'] === 'string' ? body['query'].trim() : '';
      if (!query) {
        throw new ApiError('BAD_REQUEST', 'Missing required field: query.', 400);
      }
      if (query.length > 500) {
        throw new ApiError('BAD_REQUEST', 'Field query must be 500 characters or fewer.', 400);
      }

      const rawMax = body['maxResults'];
      let maxResultCount = 5;
      if (rawMax !== undefined) {
        if (typeof rawMax !== 'number' || !Number.isInteger(rawMax) || rawMax < 1 || rawMax > 20) {
          throw new ApiError('BAD_REQUEST', 'Field maxResults must be an integer between 1 and 20.', 400);
        }
        maxResultCount = rawMax;
      }

      const cacheKey = `${query.toLowerCase()}|${maxResultCount}`;
      const cached = searchCache.get(cacheKey);
      if (cached && cached.expiresAt > now().getTime()) {
        return { places: cached.places, attribution: ATTRIBUTION, cache: 'hit' };
      }

      await meterPlacesCall(config, db, now(), request.ip || 'unknown');
      const places = await fetchPlacesSearch(config.googlePlacesApiKey, query, maxResultCount);
      searchCache.set(cacheKey, { places, expiresAt: now().getTime() + SEARCH_CACHE_TTL_MS });
      return { places, attribution: ATTRIBUTION, cache: 'miss' };
    });

    /**
     * GET /api/v1/places/:placeId
     *
     * Returns full place details from Google Places (New).
     * placeId is the Google Places "resource name id" (e.g. ChIJ…).
     * Also includes formattedAddress to distinguish branches.
     * Always includes Google attribution metadata.
     */
    app.get<{ Params: { placeId: string } }>('/places/:placeId', async (request) => {
      assertPlacesEnabled(config);
      if (!config.googlePlacesApiKey) {
        throw new ApiError(
          'PROVIDER_NOT_CONFIGURED',
          'Google Places discovery is not available in this deployment (GOOGLE_PLACES_API_KEY not configured).',
          503,
        );
      }

      const { placeId } = request.params;
      if (!placeId || placeId.length > 500) {
        throw new ApiError('BAD_REQUEST', 'Invalid placeId.', 400);
      }

      await meterPlacesCall(config, db, now(), request.ip || 'unknown');
      const place = await fetchPlaceDetails(config.googlePlacesApiKey, placeId);
      if (!place) {
        throw new ApiError('NOT_FOUND', `Place not found: ${placeId}.`, 404);
      }

      return { place, attribution: ATTRIBUTION };
    });
  };
}
