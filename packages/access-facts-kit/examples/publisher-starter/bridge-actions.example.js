/**
 * Minimal read-bridge actions for a venue origin.
 * Mount these through the agentic-web action bridge so peer coordinators can
 * call get_access_snapshot after exact-origin consent — never receive private
 * visitor requirements.
 *
 * Replace loadPublishedSnapshot() with your API or static JSON fetch.
 */

/** @returns {Promise<object>} AccessSnapshot */
async function loadPublishedSnapshot() {
  const response = await fetch('/api/v1/venues/YOUR_VENUE_ID/snapshot');
  if (!response.ok) throw new Error(`snapshot HTTP ${response.status}`);
  return response.json();
}

export const actions = {
  async get_access_snapshot() {
    return loadPublishedSnapshot();
  },
  async get_visit_options() {
    const snapshot = await loadPublishedSnapshot();
    return {
      venueId: snapshot.venueId,
      revision: snapshot.revision,
      visitOptions: snapshot.visitOptions,
    };
  },
};
