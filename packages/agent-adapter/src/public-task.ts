export type PublicResearchTask = {
  venueId: string;
  visitDate: string;
  destinationOrigin: string;
  networkUrl: string;
  requestText: string;
};

const VENUE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,80}$/;
const VISIT_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Build the only peer request shape AccessRelay allows.
 * Never includes RequirementProfile, raw prompts, or personal details.
 */
export function buildPublicResearchTask(input: {
  venueId: string;
  visitDate: string;
  destinationOrigin: string;
  networkName: string;
}): PublicResearchTask {
  if (!VENUE_ID.test(input.venueId)) {
    throw new Error('venueId is not an allowlisted public id.');
  }
  if (!VISIT_DATE.test(input.visitDate)) {
    throw new Error('visitDate must be YYYY-MM-DD.');
  }
  const destinationOrigin = new URL(input.destinationOrigin).origin;
  if (destinationOrigin !== input.destinationOrigin.replace(/\/$/, '')) {
    throw new Error('destinationOrigin must be an exact origin.');
  }
  const networkUrl = `${destinationOrigin}/${input.networkName}`;
  const requestText =
    `Return published access facts for ${input.venueId} for ${input.visitDate}.`;
  return {
    venueId: input.venueId,
    visitDate: input.visitDate,
    destinationOrigin,
    networkUrl,
    requestText,
  };
}
