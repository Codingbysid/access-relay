const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8787';
export const VENUE_ID = import.meta.env.VITE_VENUE_ID || 'museum-demo';

export type PublicSnapshot = {
  venueId: string;
  revision: number;
  publishedAt: string;
  facts: Array<{ id: string; property: string; value: unknown }>;
};

export type DraftResponse = {
  draftVersion: number;
  etag: string;
  currentPublishedRevision: number | null;
  document: {
    facts: Array<Record<string, unknown>>;
    [key: string]: unknown;
  };
};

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

export async function fetchPublicSnapshot(): Promise<PublicSnapshot> {
  const response = await fetch(`${API_BASE}/api/v1/venues/${VENUE_ID}/snapshot`);
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as PublicSnapshot;
}

export async function loadDraft(credential: AuthCredential): Promise<DraftResponse> {
  const response = await fetch(`${API_BASE}/api/v1/admin/venues/${VENUE_ID}/draft`, {
    headers: buildAuthHeaders(credential),
  });
  if (!response.ok) throw new Error(await response.text());
  return (await response.json()) as DraftResponse;
}

export async function saveDraft(
  credential: AuthCredential,
  etag: string,
  document: DraftResponse['document'],
): Promise<DraftResponse> {
  const response = await fetch(`${API_BASE}/api/v1/admin/venues/${VENUE_ID}/draft`, {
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
): Promise<PublishResponse> {
  const response = await fetch(`${API_BASE}/api/v1/admin/venues/${VENUE_ID}/publish`, {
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

export function setLiftStatus(
  document: DraftResponse['document'],
  status: 'operational' | 'unavailable',
  now: Date = new Date(),
): DraftResponse['document'] {
  const observedAt = now.toISOString();
  const validUntil = new Date(now.getTime() + 15 * 60 * 1000).toISOString();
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
