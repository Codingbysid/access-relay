import { afterEach, describe, expect, it, vi } from 'vitest';
import { areaForSearch, buildSearchRequestBody, getPlaceDetails } from './places-api.js';

describe('getPlaceDetails', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('fetches Enterprise details and returns websiteUri, openingHours, and accessibilityOptions', async () => {
    const fetchSpy = vi.fn(async () =>
      Response.json({
        place: {
          placeId: 'ChIJ123',
          displayName: 'MAP Bengaluru',
          formattedAddress: 'Kasturba Rd, Bengaluru',
          websiteUri: 'https://map-india.org/',
          googleMapsUri: 'https://maps.google.com/?cid=1',
          regularOpeningHours: { weekdayDescriptions: ['Tuesday: 10:00 AM – 6:30 PM'] },
          utcOffsetMinutes: 330,
          accessibilityOptions: {
            wheelchairAccessibleParking: true,
            wheelchairAccessibleEntrance: true,
            wheelchairAccessibleRestroom: true,
            wheelchairAccessibleSeating: null,
          },
        },
        attribution: { provider: 'Google Places', termsOfServiceUrl: '', note: '' },
      }),
    );
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const res = await getPlaceDetails('ChIJ123');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.place.websiteUri).toBe('https://map-india.org/');
      expect(res.place.regularOpeningHours?.weekdayDescriptions).toEqual([
        'Tuesday: 10:00 AM – 6:30 PM',
      ]);
      expect(res.place.accessibilityOptions?.wheelchairAccessibleEntrance).toBe(true);
    }
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/places/ChIJ123'),
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('returns structured error on 404 or 503', async () => {
    globalThis.fetch = vi.fn(async () =>
      Response.json(
        { error: { code: 'PROVIDER_NOT_CONFIGURED', message: 'Not configured' } },
        { status: 503 },
      ),
    ) as unknown as typeof fetch;

    const res = await getPlaceDetails('ChIJ123');
    expect(res).toEqual({
      ok: false,
      error: 'Not configured',
      code: 'PROVIDER_NOT_CONFIGURED',
    });
  });
});

describe('buildSearchRequestBody', () => {
  it('sends the area and coarsened coordinates, never anything personal', () => {
    expect(buildSearchRequestBody('cafe', { area: ' Indiranagar ', location: { lat: 12.97162, lng: 77.59461 } })).toEqual({
      query: 'cafe',
      maxResults: 8,
      area: 'Indiranagar',
      location: { lat: 12.97, lng: 77.59 },
    });
    expect(buildSearchRequestBody('cafe')).toEqual({ query: 'cafe', maxResults: 8 });
  });
});

describe('areaForSearch', () => {
  it('drops the geolocation placeholder and any area when coordinates are used', () => {
    expect(areaForSearch('Using your current location', null)).toBeUndefined();
    expect(areaForSearch('Bengaluru', { lat: 1, lng: 1 })).toBeUndefined();
    expect(areaForSearch(' Bengaluru ', null)).toBe('Bengaluru');
  });
});
