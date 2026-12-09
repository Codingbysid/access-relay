import { validateAccessSnapshot, type AccessSnapshot } from '@accessrelay/contracts';
import { API_BASE_URL } from './config.js';

export type SnapshotFetch = {
  snapshot: AccessSnapshot;
  etag: string | null;
  fetchedAt: string;
};

export async function fetchVenueSnapshot(
  venueId: string,
  options: { ifNoneMatch?: string | null; fetchedAt: string } = { fetchedAt: '' },
): Promise<SnapshotFetch | { notModified: true; etag: string | null }> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.ifNoneMatch) headers['If-None-Match'] = options.ifNoneMatch;

  const response = await fetch(`${API_BASE_URL}/api/v1/venues/${encodeURIComponent(venueId)}/snapshot`, {
    method: 'GET',
    headers,
  });

  const etag = response.headers.get('etag');
  if (response.status === 304) {
    return { notModified: true, etag };
  }
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Snapshot fetch failed (${response.status}): ${text.slice(0, 200)}`);
  }

  const raw: unknown = await response.json();
  const validated = validateAccessSnapshot(raw);
  if (!validated.ok) {
    throw new Error(`Snapshot failed contract validation: ${validated.issues.join('; ')}`);
  }

  return {
    snapshot: validated.value,
    etag,
    fetchedAt: options.fetchedAt,
  };
}
