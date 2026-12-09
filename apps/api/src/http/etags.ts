export function draftEtag(publicVenueId: string, draftVersion: number): string {
  return `"draft-${publicVenueId}-v${draftVersion}"`;
}

export function snapshotEtag(publicVenueId: string, revision: number): string {
  return `"venue-${publicVenueId}-revision-${revision}"`;
}

export function parseIfMatch(header: string | undefined): string | undefined {
  if (!header) return undefined;
  return header.trim();
}

export function etagMatches(header: string | undefined, expected: string): boolean {
  if (!header) return false;
  const values = header.split(',').map((part) => part.trim());
  return values.includes(expected) || values.includes('*');
}
