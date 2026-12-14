/**
 * staff-reply.ts
 *
 * Converts a staff reply that the visitor pasted and transcribed in their own browser into
 * `EvidenceClaim`s. Pure and clock-free: every timestamp comes from the caller's `StaffReplyLog`.
 *
 * The claims are tagged `sourceType: 'staff_reply_logged_by_user'` so every surface can say that
 * AccessRelay did not receive or verify the email; the visitor logged it locally.
 */

import { STAFF_REPLY_PROPERTIES } from '@accessrelay/contracts';
import type { EvidenceClaim, StaffReplyLog, StaffReplyProperty } from '@accessrelay/contracts';

/** Longest excerpt kept as a claim quote (well under the contract's 10 000 character limit). */
export const STAFF_REPLY_MAX_EXCERPT_CHARS = 2000;
export const STAFF_REPLY_MIN_WIDTH_CM = 20;
export const STAFF_REPLY_MAX_WIDTH_CM = 300;

export interface StaffReplyVenue {
  venueId: string;
  branchName: string;
  /** Public page the claim relates to (the venue website); never an email address. */
  sourceUrl: string;
}

export type StaffReplyValidation = { ok: true } | { ok: false; errors: string[] };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Normalised excerpt: trimmed, whitespace collapsed to single spaces, capped in length. */
export function normalizeStaffReplyExcerpt(excerpt: string): string {
  const collapsed = excerpt.replace(/\s+/g, ' ').trim();
  return collapsed.length > STAFF_REPLY_MAX_EXCERPT_CHARS
    ? `${collapsed.slice(0, STAFF_REPLY_MAX_EXCERPT_CHARS - 1)}…`
    : collapsed;
}

/** `YYYY-MM-DD` → ISO-8601 instant at the start of that UTC day, or null when invalid. */
export function staffReplyDateToInstant(replyDate: string): string | null {
  if (!DATE_ONLY.test(replyDate)) return null;
  const ms = Date.parse(`${replyDate}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return null;
  const iso = new Date(ms).toISOString();
  return iso.startsWith(replyDate) ? iso : null;
}

/**
 * Validate a log. `todayLocalDate` (injected, `YYYY-MM-DD`) rejects reply dates in the future.
 */
export function validateStaffReplyLog(log: StaffReplyLog, todayLocalDate: string): StaffReplyValidation {
  const errors: string[] = [];
  if (normalizeStaffReplyExcerpt(log.excerpt) === '') {
    errors.push('Paste the part of the staff reply that confirms these facts.');
  }
  if (staffReplyDateToInstant(log.replyDate) === null) {
    errors.push('Enter the date of the reply.');
  } else if (log.replyDate > todayLocalDate) {
    errors.push('The reply date cannot be in the future.');
  }
  const entries = Object.entries(log.facts).filter(([, value]) => value !== undefined);
  if (entries.length === 0) {
    errors.push('Choose at least one fact that the reply confirms.');
  }
  for (const [property, value] of entries) {
    if (!(STAFF_REPLY_PROPERTIES as readonly string[]).includes(property)) {
      errors.push(`"${property}" cannot be logged from a staff reply.`);
    } else if (property === 'clear_width_cm') {
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < STAFF_REPLY_MIN_WIDTH_CM ||
        value > STAFF_REPLY_MAX_WIDTH_CM
      ) {
        errors.push(
          `Enter the clear width in cm (${STAFF_REPLY_MIN_WIDTH_CM}–${STAFF_REPLY_MAX_WIDTH_CM}).`,
        );
      }
    } else if (typeof value !== 'boolean') {
      errors.push(`Answer Yes or No for ${property}.`);
    }
  }
  return errors.length === 0 ? { ok: true } : { ok: false, errors };
}

/**
 * One `staff_confirmed` claim per confirmed fact. Returns an empty array for an invalid log, so a
 * corrupted localStorage entry can never inject evidence.
 */
export function staffReplyToClaims(log: StaffReplyLog, venue: StaffReplyVenue): EvidenceClaim[] {
  const observed = staffReplyDateToInstant(log.replyDate);
  const quote = normalizeStaffReplyExcerpt(log.excerpt);
  if (observed === null || quote === '' || Number.isNaN(Date.parse(log.loggedAt))) return [];

  const claims: EvidenceClaim[] = [];
  for (const property of STAFF_REPLY_PROPERTIES as readonly StaffReplyProperty[]) {
    const value = log.facts[property];
    if (value === undefined) continue;
    if (property === 'clear_width_cm') {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) continue;
    } else if (typeof value !== 'boolean') {
      continue;
    }
    claims.push({
      venueId: venue.venueId,
      branchName: venue.branchName,
      property,
      value,
      ...(property === 'clear_width_cm' ? { unit: 'cm' } : {}),
      state: 'known',
      sourceUrl: venue.sourceUrl,
      sourceType: 'staff_reply_logged_by_user',
      supportingQuote: quote,
      retrievedAt: log.loggedAt,
      observedOrPublishedAt: observed,
      verificationState: 'staff_confirmed',
    });
  }
  return claims;
}
