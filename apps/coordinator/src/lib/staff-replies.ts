/**
 * Local-only staff reply log helpers. Replies are pasted by the visitor, kept in React state and
 * localStorage, and never sent to the research API, peer venue actions or any server.
 */
import { STAFF_REPLY_PROPERTIES, type StaffReplyLog, type StaffReplyProperty } from '@accessrelay/contracts';
import { staffReplyToClaims, validateStaffReplyLog } from '@accessrelay/access-engine';

const MAX_REPLIES = 40;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse persisted replies from localStorage. Anything that is not a well-formed log that converts
 * to at least one claim is dropped, so corrupted storage can never inject evidence.
 */
export function parseStoredStaffReplies(raw: unknown): StaffReplyLog[] {
  if (!Array.isArray(raw)) return [];
  const out: StaffReplyLog[] = [];
  for (const item of raw.slice(0, MAX_REPLIES)) {
    if (!isRecord(item)) continue;
    const { id, stopId, replyDate, excerpt, loggedAt, facts } = item;
    if (
      typeof id !== 'string' ||
      typeof stopId !== 'string' ||
      typeof replyDate !== 'string' ||
      typeof excerpt !== 'string' ||
      typeof loggedAt !== 'string' ||
      !isRecord(facts)
    ) {
      continue;
    }
    const cleanFacts: StaffReplyLog['facts'] = {};
    for (const property of STAFF_REPLY_PROPERTIES as readonly StaffReplyProperty[]) {
      const value = facts[property];
      if (property === 'clear_width_cm' ? typeof value === 'number' : typeof value === 'boolean') {
        cleanFacts[property] = value as never;
      }
    }
    const log: StaffReplyLog = { id, stopId, replyDate, excerpt, loggedAt, facts: cleanFacts };
    // Same-day replies are valid; the future-date rule only applies when entering a new reply.
    if (!validateStaffReplyLog(log, '9999-12-31').ok) continue;
    if (staffReplyToClaims(log, { venueId: 'x', branchName: 'x', sourceUrl: 'urn:x' }).length === 0) continue;
    out.push(log);
  }
  return out;
}

export function repliesForStop(replies: readonly StaffReplyLog[], stopId: string): StaffReplyLog[] {
  return replies.filter((r) => r.stopId === stopId);
}
