/**
 * claim-rules.ts
 *
 * Strict, pure wording rules shared by the research API (extraction) and the
 * access engine (evaluation). A quote only supports an evidence property when it
 * says the specific thing the property means. Vague, adjacent or negated wording
 * never supports a `true` claim.
 *
 * Examples that must NOT pass:
 * - "all galleries are wheelchair accessible"            (galleries are not the entrance)
 * - "All restrooms are suited for children with additional needs"   (not wheelchair toilets)
 * - "designated parking for parents of children with additional needs" (not accessible parking)
 * - "All floors are accessible via lift ..."             (a lift exists, not that it works today)
 */

export type ClaimRuleResult = { ok: true } | { ok: false; reason: string };

export interface ClaimRuleContext {
  /** ISO-8601 instant when the page says the information was published/observed. */
  observedOrPublishedAt?: string | null;
  appliesFrom?: string | null;
}

const NEGATED =
  /\b(?:not|isn['’]t|aren['’]t|cannot|can['’]t|unavailable|inaccessible|unable|lacks?|without|except|unless|no\s+(?:step[-\s]?free|wheelchair|accessible|level|lift|ramp|disabled))\b/i;

/** Wording that points at children / parents / developmental needs rather than wheelchair access. */
const CHILD_CONTEXT =
  /\b(?:children|child|kids?|parents?|additional\s+needs|special\s+needs|autis\w*|asd|sensory)\b/i;

/** Explicit wheelchair / disability wording. */
const EXPLICIT_ACCESS =
  /\b(?:wheel\s?chairs?|disabled|disability|disabilities|blue\s+badge|pwd|handicap(?:ped)?|mobility\s+(?:impair\w*|aid\w*))\b/i;

const STEP_FREE_ENTRANCE: RegExp[] = [
  /\b(?:step[-\s]?free|level|ramped|barrier[-\s]?free|wheelchair[-\s]?accessible|accessible)\s+(?:main\s+|front\s+|public\s+|visitor\s+)?(?:entrance|entry|doorway|door)\b/i,
  /\b(?:entrance|entry|main\s+door|front\s+door)\b[^.?!]{0,60}\b(?:step[-\s]?free|level|wheelchair[-\s]?accessible|ramped|barrier[-\s]?free|no\s+steps)\b/i,
  /\bstep[-\s]?free\s+(?:access|route|entry)\s+(?:to|into|from)\s+(?:the\s+)?(?:building|venue|museum|premises|caf[eé]|restaurant|entrance|street)\b/i,
  /\bno\s+steps\s+(?:at|to|into)\s+(?:the\s+)?(?:entrance|entry|building|venue)\b/i,
];

const TOILET: RegExp[] = [
  /\b(?:wheel\s?chair|disabled|disability|accessible|pwd|handicap(?:ped)?)(?:[-\s]+(?:accessible|friendly))?[-\s]+(?:toilets?|restrooms?|bathrooms?|washrooms?|wc|lavator(?:y|ies))\b/i,
  /\b(?:toilets?|restrooms?|bathrooms?|washrooms?|wc)\b[^.?!]{0,40}\b(?:wheel\s?chair[-\s]?(?:accessible|friendly)|for\s+wheel\s?chair\s+users|accessible\s+to\s+wheel\s?chair)/i,
];

const GRAB_RAILS = /\b(?:grab|support)[-\s]+(?:rails?|bars?|handles?)\b/i;

const PARKING: RegExp[] = [
  /\b(?:wheel\s?chair|disabled|disability|blue\s+badge|pwd|handicap(?:ped)?)(?:[-\s]+accessible)?[-\s]+(?:parking|car\s+park|bays?|spaces?)\b/i,
  /\bparking\b[^.?!]{0,50}\b(?:for|reserved\s+for)\s+(?:wheel\s?chair|disabled|blue\s+badge|people\s+with\s+disabilit)/i,
  /\baccessible\s+(?:car\s+)?parking(?:\s+(?:bays?|spaces?))?\b/i,
];

const RAMP =
  /\b(?:ramps?\s+(?:access|available|provided|at|to|into)|(?:permanent|portable|fixed|temporary)\s+ramps?|ramped\s+(?:entrance|access))\b/i;

const LIFT = /\b(?:lifts?|elevators?)\b/i;
const LIFT_OPERATION =
  /\b(?:operational|operating|working|in\s+service|out\s+of\s+(?:service|order)|under\s+maintenance|closed\s+for\s+maintenance)\b/i;

function fail(reason: string): ClaimRuleResult {
  return { ok: false, reason };
}

function matchesAny(patterns: RegExp[], quote: string): boolean {
  return patterns.some((pattern) => pattern.test(quote));
}

/**
 * Does `quote` explicitly support a `true` claim for `property`?
 * Only the properties that need wording discipline are checked; other properties return ok.
 */
export function quoteSupportsProperty(
  property: string,
  quote: string,
  context: ClaimRuleContext = {},
): ClaimRuleResult {
  const text = quote.replace(/\s+/g, ' ').trim();
  if (!text) return fail('The claim has no supporting quote.');

  switch (property) {
    case 'step_free_entrance': {
      if (NEGATED.test(text)) return fail('The statement is negated or conditional, so it stays unconfirmed.');
      if (!matchesAny(STEP_FREE_ENTRANCE, text)) {
        return fail(
          'The wording does not say the entrance is step-free or wheelchair accessible (galleries or interior spaces alone do not confirm the entrance or route).',
        );
      }
      return { ok: true };
    }
    case 'accessible_toilet': {
      if (NEGATED.test(text)) return fail('The statement is negated or conditional, so it stays unconfirmed.');
      if (CHILD_CONTEXT.test(text) && !EXPLICIT_ACCESS.test(text)) {
        return fail('The wording is about children or additional needs, not wheelchair-accessible toilets.');
      }
      if (!matchesAny(TOILET, text)) {
        return fail('The wording does not explicitly mention a wheelchair-accessible or disabled toilet.');
      }
      return { ok: true };
    }
    case 'toilet_grab_rails': {
      if (NEGATED.test(text)) return fail('The statement is negated or conditional, so it stays unconfirmed.');
      return GRAB_RAILS.test(text) ? { ok: true } : fail('The wording does not mention grab rails.');
    }
    case 'accessible_parking': {
      if (NEGATED.test(text)) return fail('The statement is negated or conditional, so it stays unconfirmed.');
      if (CHILD_CONTEXT.test(text) && !EXPLICIT_ACCESS.test(text)) {
        return fail('The wording is about parents or children with additional needs, not wheelchair/Blue Badge parking.');
      }
      if (!matchesAny(PARKING, text)) {
        return fail('The wording does not explicitly mention wheelchair, disabled or Blue Badge parking.');
      }
      return { ok: true };
    }
    case 'ramp_access': {
      if (NEGATED.test(text)) return fail('The statement is negated or conditional, so it stays unconfirmed.');
      return RAMP.test(text) ? { ok: true } : fail('The wording does not say a ramp is available.');
    }
    case 'lift_present': {
      if (NEGATED.test(text)) return fail('The statement is negated or conditional, so it stays unconfirmed.');
      return LIFT.test(text) ? { ok: true } : fail('The wording does not mention a lift.');
    }
    case 'lift_state': {
      if (!LIFT.test(text) || !LIFT_OPERATION.test(text)) {
        return fail('A lift is only treated as operating when the page states its operational status.');
      }
      if (!context.observedOrPublishedAt && !context.appliesFrom) {
        return fail('Lift operation needs a dated or live status; an undated statement cannot confirm a visit day.');
      }
      return { ok: true };
    }
    default:
      return { ok: true };
  }
}

/**
 * A bare site root (or locale-only root such as /en-gb) usually describes the organisation as a
 * whole, not one branch. Facts extracted from it must not be attributed to a specific branch
 * without confirmation.
 */
export function isBrandWideHomepage(websiteUri: string | null | undefined): boolean {
  if (!websiteUri) return false;
  // The contracts package has no DOM/Node lib, so parse the path by hand.
  const match = /^https?:\/\/[^/?#\s]+(\/[^?#\s]*)?(?:[?#].*)?$/i.exec(websiteUri.trim());
  if (!match) return false;
  const path = (match[1] ?? '').replace(/\/+$/, '');
  if (path === '') return true;
  return /^\/[a-z]{2}(?:[-_][a-z]{2})?$/i.test(path);
}
