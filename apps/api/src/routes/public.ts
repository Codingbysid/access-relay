import type { FastifyPluginAsync } from 'fastify';
import { publicSnapshotProjection } from '../domain/draft.js';
import { ApiError } from '../errors.js';
import { etagMatches, snapshotEtag } from '../http/etags.js';
import {
  getCurrentPublication,
  getPublicationRevision,
  getVenueByPublicId,
  listPublisherVenues,
} from '../repository/venues.js';

export const publicRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: { publisherId: string } }>('/publishers/:publisherId/venues', async (request) => {
    const rows = await listPublisherVenues(app.db, request.params.publisherId);
    return {
      publisherId: request.params.publisherId,
      venues: rows
        .filter((row) => row.revision !== null)
        .map((row) => ({
          venueId: row.public_id,
          label: row.label,
          slug: row.slug,
          dataMode: row.data_mode,
          revision: row.revision,
          publishedAt: row.published_at?.toISOString() ?? null,
        })),
    };
  });

  app.get<{ Params: { venueId: string } }>('/venues/:venueId/snapshot', async (request, reply) => {
    const venue = await getVenueByPublicId(app.db, request.params.venueId);
    if (!venue) throw new ApiError('NOT_FOUND', 'Venue not found.', 404);
    const publication = await getCurrentPublication(app.db, venue.id);
    if (!publication) throw new ApiError('NOT_FOUND', 'No published snapshot for this venue.', 404);

    const etag = snapshotEtag(venue.public_id, publication.revision);
    reply.header('ETag', etag);
    reply.header('Cache-Control', 'public, max-age=0, must-revalidate');
    if (etagMatches(request.headers['if-none-match'], etag)) {
      return reply.code(304).send();
    }
    return publicSnapshotProjection(publication.snapshot);
  });

  app.get<{ Params: { venueId: string; revision: string } }>(
    '/venues/:venueId/revisions/:revision',
    async (request, reply) => {
      const revision = Number(request.params.revision);
      if (!Number.isInteger(revision) || revision < 1) {
        throw new ApiError('BAD_REQUEST', 'Revision must be a positive integer.', 400);
      }
      const venue = await getVenueByPublicId(app.db, request.params.venueId);
      if (!venue) throw new ApiError('NOT_FOUND', 'Venue not found.', 404);
      const publication = await getPublicationRevision(app.db, venue.id, revision);
      if (!publication) throw new ApiError('NOT_FOUND', 'Revision not found.', 404);

      const etag = snapshotEtag(venue.public_id, publication.revision);
      reply.header('ETag', etag);
      reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      return publicSnapshotProjection(publication.snapshot);
    },
  );

  app.get<{ Params: { venueId: string }; Querystring: { date?: string } }>(
    '/venues/:venueId/visit-options',
    async (request) => {
      const venue = await getVenueByPublicId(app.db, request.params.venueId);
      if (!venue) throw new ApiError('NOT_FOUND', 'Venue not found.', 404);
      const publication = await getCurrentPublication(app.db, venue.id);
      if (!publication) throw new ApiError('NOT_FOUND', 'No published snapshot for this venue.', 404);

      const date = request.query.date;
      if (date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw new ApiError('BAD_REQUEST', 'Visit date must be YYYY-MM-DD.', 400);
      }

      const snapshot = publicSnapshotProjection(publication.snapshot);
      return {
        venueId: venue.public_id,
        revision: snapshot.revision,
        visitDate: date ?? null,
        visitOptions: snapshot.visitOptions,
      };
    },
  );
};
