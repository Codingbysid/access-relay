const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8787';
export const DEFAULT_VENUE_ID = import.meta.env.VITE_VENUE_ID || 'museum-demo';
/** @deprecated Prefer explicit venueId arguments; kept for older imports/tests. */
export const VENUE_ID = DEFAULT_VENUE_ID;

export type PublicSnapshot = {
  venueId: string;
  revision: number;
  publishedAt: string;
  dataMode?: string;
  facts: Array<{ id: string; property: string; value: unknown; state?: string; basis?: string }>;
  visitOptions?: Array<{ id: string; label?: string; opensAt?: string; closesAt?: string }>;
};

export type StaffVenueSummary = {
  venueId: string;
  label: string;
  role: string;
  publisherId: string;
  draftVersion: number | null;
  currentRevision: number | null;
};

export type PublicationHistoryItem = {
  revision: number;
  publishedAt: string;
  publishedBy: string;
  changeSummary: string;
  contentHash: string;
};

export type DraftResponse = {
  draftVersion: number;
  etag: string;
  currentPublishedRevision: number | null;
  document: {
    facts: Array<Record<string, unknown>>;
    visitOptions?: Array<Record<string, unknown>>;
    [key: string]: unknown;
  };
};

export type TriStateBool = 'true' | 'false' | 'unknown';

export type PublishResponse = {
  venueId: string;
  revision: number;
  etag: string;
  reused?: boolean;
};

export type AuthCredential =
  | { mode: 'bearer'; token: string }
  | { mode: 'test'; subject: string };

export function buildAuthHeaders(
  credential: AuthCredential,
  isDev: boolean = import.meta.env.DEV,
): HeadersInit {
  if (credential.mode === 'test') {
    if (!isDev) {
      throw new Error('Test-subject auth is only permitted in local development mode.');
    }
    const subject = credential.subject.trim();
    if (!subject) throw new Error('Test staff subject is required.');
    return {
      Authorization: `Bearer test:${subject}`,
      Accept: 'application/json',
    };
  }
  const token = credential.token.trim();
  if (!token) throw new Error('Staff access token is required.');
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };
}

export async function fetchPublicSnapshot(venueId: string = DEFAULT_VENUE_ID): Promise<PublicSnapshot> {
  const response = await fetch(`${API_BASE}/api/v1/venues/${venueId}/snapshot`);
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as PublicSnapshot;
}

export async function fetchMyVenues(credential: AuthCredential): Promise<StaffVenueSummary[]> {
  const response = await fetch(`${API_BASE}/api/v1/admin/me/venues`, {
    headers: buildAuthHeaders(credential),
  });
  if (!response.ok) throw new Error(await response.text());
  const body = (await response.json()) as { venues?: StaffVenueSummary[] };
  return Array.isArray(body.venues) ? body.venues : [];
}

export async function fetchPublicationHistory(
  credential: AuthCredential,
  venueId: string,
): Promise<PublicationHistoryItem[]> {
  const response = await fetch(`${API_BASE}/api/v1/admin/venues/${venueId}/history`, {
    headers: buildAuthHeaders(credential),
  });
  if (!response.ok) throw new Error(await response.text());
  const body = (await response.json()) as { publications?: PublicationHistoryItem[] };
  return Array.isArray(body.publications) ? body.publications : [];
}

export async function loadDraft(
  credential: AuthCredential,
  venueId: string = DEFAULT_VENUE_ID,
): Promise<DraftResponse> {
  const response = await fetch(`${API_BASE}/api/v1/admin/venues/${venueId}/draft`, {
    headers: buildAuthHeaders(credential),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as DraftResponse;
}

export async function saveDraft(
  credential: AuthCredential,
  etag: string,
  document: DraftResponse['document'],
  venueId: string = DEFAULT_VENUE_ID,
): Promise<DraftResponse> {
  const response = await fetch(`${API_BASE}/api/v1/admin/venues/${venueId}/draft`, {
    method: 'PUT',
    headers: {
      ...buildAuthHeaders(credential),
      'Content-Type': 'application/json',
      'If-Match': etag,
    },
    body: JSON.stringify({ document }),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as DraftResponse;
}

/** Real server-backed publish — not a frontend-only mock. */
export async function publishDraft(
  credential: AuthCredential,
  input: {
    draftVersion: number;
    expectedPublishedRevision: number;
    changeSummary: string;
    idempotencyKey: string;
  },
  venueId: string = DEFAULT_VENUE_ID,
): Promise<PublishResponse> {
  const response = await fetch(`${API_BASE}/api/v1/admin/venues/${venueId}/publish`, {
    method: 'POST',
    headers: {
      ...buildAuthHeaders(credential),
      'Content-Type': 'application/json',
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({
      draftVersion: input.draftVersion,
      expectedPublishedRevision: input.expectedPublishedRevision,
      changeSummary: input.changeSummary,
    }),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as PublishResponse;
}

export function liftFactValue(snapshot: PublicSnapshot): 'operational' | 'unavailable' | 'missing' {
  const lift = snapshot.facts.find((fact) => fact.id === 'f-lift-main');
  if (!lift) return 'missing';
  return lift.value === 'operational' || lift.value === 'unavailable' ? lift.value : 'missing';
}

export function readFactNumber(snapshot: PublicSnapshot, factId: string): number | null {
  const fact = snapshot.facts.find((item) => item.id === factId);
  return typeof fact?.value === 'number' && Number.isFinite(fact.value) ? fact.value : null;
}

export function readTriStateBool(snapshot: PublicSnapshot, factId: string): TriStateBool {
  const fact = snapshot.facts.find((item) => item.id === factId);
  if (!fact || fact.state === 'unknown' || fact.value === null || fact.value === undefined) {
    return 'unknown';
  }
  if (fact.value === true) return 'true';
  if (fact.value === false) return 'false';
  return 'unknown';
}

export function readOpeningHours(snapshot: PublicSnapshot): { opensAt: string; closesAt: string } {
  const option = snapshot.visitOptions?.[0];
  return {
    opensAt: typeof option?.opensAt === 'string' ? option.opensAt : '09:00',
    closesAt: typeof option?.closesAt === 'string' ? option.closesAt : '17:00',
  };
}

/** Demo judging uses a long window; live ops use a short reconfirm window. */
export type LiftValidityWindow = 'demo_judging_30d' | 'live_operational_15m';

export function liftValidUntilIso(window: LiftValidityWindow, now: Date = new Date()): string {
  const ms =
    window === 'demo_judging_30d' ? 30 * 24 * 60 * 60 * 1000 : 15 * 60 * 1000;
  return new Date(now.getTime() + ms).toISOString();
}

export function setLiftStatus(
  document: DraftResponse['document'],
  status: 'operational' | 'unavailable',
  now: Date = new Date(),
  options?: { validityWindow?: LiftValidityWindow; validUntil?: string },
): DraftResponse['document'] {
  const observedAt = now.toISOString();
  const validUntil =
    options?.validUntil ??
    liftValidUntilIso(options?.validityWindow ?? 'live_operational_15m', now);
  if (Number.isNaN(Date.parse(validUntil))) {
    throw new Error('Lift validUntil must be a valid ISO-8601 timestamp.');
  }
  return {
    ...document,
    facts: document.facts.map((fact) =>
      fact.id === 'f-lift-main'
        ? {
            ...fact,
            value: status,
            state: 'known',
            observedAt,
            validUntil,
          }
        : fact,
    ),
  };
}

export function setDoorwayWidths(
  document: DraftResponse['document'],
  updates: { mainWidthCm?: number; sideWidthCm?: number },
  now: Date = new Date(),
): DraftResponse['document'] {
  const observedAt = now.toISOString();
  const validUntil = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();
  return {
    ...document,
    facts: document.facts.map((fact) => {
      if (fact.id === 'w-seg-main' && updates.mainWidthCm !== undefined) {
        if (!Number.isFinite(updates.mainWidthCm) || updates.mainWidthCm <= 0) {
          throw new Error('Main entrance clear width must be a positive number in cm.');
        }
        return {
          ...fact,
          value: updates.mainWidthCm,
          unit: 'cm',
          state: 'known',
          observedAt,
          validUntil,
        };
      }
      if (fact.id === 'w-seg-side' && updates.sideWidthCm !== undefined) {
        if (!Number.isFinite(updates.sideWidthCm) || updates.sideWidthCm <= 0) {
          throw new Error('Side entrance clear width must be a positive number in cm.');
        }
        return {
          ...fact,
          value: updates.sideWidthCm,
          unit: 'cm',
          state: 'known',
          observedAt,
          validUntil,
        };
      }
      return fact;
    }),
  };
}

export function setToiletFacts(
  document: DraftResponse['document'],
  updates: { toiletPresent: TriStateBool; toiletGrabRails: TriStateBool },
  now: Date = new Date(),
): DraftResponse['document'] {
  const observedAt = now.toISOString();
  const validUntil = new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000).toISOString();

  function applyTriState(fact: Record<string, unknown>, next: TriStateBool): Record<string, unknown> {
    if (next === 'unknown') {
      return {
        ...fact,
        value: null,
        state: 'unknown',
        observedAt: null,
        validUntil: null,
      };
    }
    return {
      ...fact,
      value: next === 'true',
      state: 'known',
      observedAt,
      validUntil,
    };
  }

  return {
    ...document,
    facts: document.facts.map((fact) => {
      if (fact.id === 'f-toilet-present') return applyTriState(fact, updates.toiletPresent);
      if (fact.id === 'f-toilet-grab') return applyTriState(fact, updates.toiletGrabRails);
      return fact;
    }),
  };
}

export function setOpeningHours(
  document: DraftResponse['document'],
  hours: { opensAt: string; closesAt: string },
): DraftResponse['document'] {
  const opensAt = hours.opensAt.trim();
  const closesAt = hours.closesAt.trim();
  if (!/^\d{2}:\d{2}$/.test(opensAt) || !/^\d{2}:\d{2}$/.test(closesAt)) {
    throw new Error('Opening hours must use HH:MM clock format.');
  }
  const options = Array.isArray(document.visitOptions) ? document.visitOptions : [];
  return {
    ...document,
    visitOptions: options.map((option) => ({
      ...option,
      opensAt,
      closesAt,
    })),
  };
}
