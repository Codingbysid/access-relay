export type SourceTier = 'official' | 'third_party_web';

export interface WebFallbackSource {
  title: string;
  url: string;
  domain: string;
  publishedDate: string | null; // ISO YYYY-MM-DD or YYYY-MM if explicitly found, else null
  ageLabel: string; // e.g. "4 months ago", "2 years ago", or "Date unknown"
}

export interface WebFallbackFinding {
  needKey: string; // e.g. "step_free", "doorway_width", "accessible_toilet", "lift", "parking"
  sourceTier: 'third_party_web';
  status: 'needs_confirmation'; // Always capped; never auto-marked "meets"
  summary: string;
  source: WebFallbackSource;
}

export interface WebFallbackResult {
  findings: WebFallbackFinding[];
  searchEntryPointHtml: string | null;
  queriedAt: string;
}

/**
 * Computes a human-readable age label from an explicit publication/update date.
 * Returns "Date unknown" if the date is missing, invalid, or in the future.
 */
export function computeSourceAgeLabel(
  publishedDate: string | null | undefined,
  now: Date = new Date(),
): string {
  if (!publishedDate || typeof publishedDate !== 'string') return 'Date unknown';
  const trimmed = publishedDate.trim();
  if (!trimmed) return 'Date unknown';
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return 'Date unknown';
  const diffMs = now.getTime() - parsed.getTime();
  if (diffMs < 0) return 'Date unknown';
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
  if (diffDays < 30) return diffDays <= 1 ? 'Updated recently' : `${diffDays} days ago`;
  const diffMonths = Math.floor(diffDays / 30.44);
  if (diffMonths < 12) return diffMonths === 1 ? '1 month ago' : `${diffMonths} months ago`;
  const diffYears = Math.floor(diffMonths / 12);
  return diffYears === 1 ? '1 year ago' : `${diffYears} years ago`;
}
