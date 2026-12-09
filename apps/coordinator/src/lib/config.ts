export const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8787').replace(
  /\/$/,
  '',
);

export const MUSEUM_ORIGIN = (import.meta.env.VITE_MUSEUM_ORIGIN || 'http://localhost:8081').replace(
  /\/$/,
  '',
);

export const CAFES_ORIGIN = (import.meta.env.VITE_CAFES_ORIGIN || 'http://127.0.0.1:8082').replace(
  /\/$/,
  '',
);

export const CAFE_BRANCH_OPTIONS = [
  {
    venueId: 'cafe-riverside',
    label: 'Riverside Café',
    networkName: 'cafe_access',
  },
  {
    venueId: 'cafe-market',
    label: 'Market Café',
    networkName: 'cafe_access',
  },
] as const;

export type CafeBranchId = (typeof CAFE_BRANCH_OPTIONS)[number]['venueId'];

export const DEFAULT_STOPS = buildStops('cafe-riverside');

export function buildStops(cafeVenueId: CafeBranchId = 'cafe-riverside') {
  const cafe =
    CAFE_BRANCH_OPTIONS.find((item) => item.venueId === cafeVenueId) ?? CAFE_BRANCH_OPTIONS[0];
  return [
    {
      stopId: 'stop-museum',
      label: 'Museum',
      venueId: 'museum-demo',
      originLabel: MUSEUM_ORIGIN,
      destinationOrigin: MUSEUM_ORIGIN,
      networkName: 'museum_access',
    },
    {
      stopId: 'stop-cafe',
      label: cafe.label,
      venueId: cafe.venueId,
      originLabel: CAFES_ORIGIN,
      destinationOrigin: CAFES_ORIGIN,
      networkName: cafe.networkName,
    },
  ] as const;
}
