/**
 * Shared public read actions for AccessRelay venue publishers.
 * Used by both page-local site-actions.js and bridge/bridge-actions.js.
 * Only allowlisted public fields: venueId and optional visitDate.
 */

const VENUE_ID = {
  type: 'string',
  minLength: 1,
  maxLength: 80,
  description: 'Exact public venue id.',
};

const VISIT_DATE = {
  type: 'string',
  format: 'date',
  description: 'Visit date as YYYY-MM-DD.',
};

/**
 * @param {{
 *   apiBaseUrl: string,
 *   publisherId: string,
 *   callerOrigins: string[],
 *   timeoutMs?: number,
 * }} config
 */
export function createVenueReadActions(config) {
  const timeoutMs = config.timeoutMs ?? 10000;
  const apiBase = config.apiBaseUrl.replace(/\/$/, '');

  async function getJson(path, signal) {
    const response = await fetch(`${apiBase}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal,
    });
    if (!response.ok) {
      const text = await response.text();
      throw new Error(`Venue API ${response.status}: ${text.slice(0, 200)}`);
    }
    return response.json();
  }

  return {
    getAccessSnapshotAction() {
      return {
        name: 'get_access_snapshot',
        description:
          'Return the entire current published AccessSnapshot for an exact public venue id. Changes nothing.',
        effect: 'read',
        availability: 'bridge',
        callerOrigins: config.callerOrigins,
        timeoutMs,
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['venueId'],
          properties: {
            venueId: VENUE_ID,
          },
        },
        execute: async (args, ctx = {}) => {
          const snapshot = await getJson(`/api/v1/venues/${encodeURIComponent(args.venueId)}/snapshot`, ctx.signal);
          if (snapshot?.venueId !== args.venueId) {
            throw new Error('Snapshot venueId did not match the requested venue.');
          }
          return snapshot;
        },
      };
    },

    getVisitOptionsAction() {
      return {
        name: 'get_visit_options',
        description:
          'Return published visit options and revision for a public venue id and ISO visit date. Changes nothing.',
        effect: 'read',
        availability: 'bridge',
        callerOrigins: config.callerOrigins,
        timeoutMs,
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['venueId', 'visitDate'],
          properties: {
            venueId: VENUE_ID,
            visitDate: VISIT_DATE,
          },
        },
        execute: async (args, ctx = {}) => {
          const query = new URLSearchParams({ date: args.visitDate });
          return getJson(
            `/api/v1/venues/${encodeURIComponent(args.venueId)}/visit-options?${query}`,
            ctx.signal,
          );
        },
      };
    },

    getPublisherVenuesAction() {
      return {
        name: 'get_publisher_venues',
        description:
          'Return this publisher\'s public venue ids and labels. No private fields. Changes nothing.',
        effect: 'read',
        availability: 'bridge',
        callerOrigins: config.callerOrigins,
        timeoutMs,
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {},
        },
        execute: async (_args, ctx = {}) => {
          return getJson(`/api/v1/publishers/${encodeURIComponent(config.publisherId)}/venues`, ctx.signal);
        },
      };
    },

    registerAll(actions) {
      actions.register(this.getAccessSnapshotAction());
      actions.register(this.getVisitOptionsAction());
      actions.register(this.getPublisherVenuesAction());
    },
  };
}
