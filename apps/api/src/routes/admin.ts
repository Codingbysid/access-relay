import type { FastifyPluginAsync } from 'fastify';
import { requireMembership } from '../auth/membership.js';
import { bearerToken } from '../auth/supabase.js';
import { publishDraft, saveDraft } from '../domain/publish.js';
import { withTransaction } from '../db.js';
import { ApiError } from '../errors.js';
import { draftEtag, etagMatches, parseIfMatch, snapshotEtag } from '../http/etags.js';
import {
  getCurrentPublication,
  getDraft,
  getVenueByPublicId,
  listHistory,
  listMembershipsForSubject,
} from '../repository/venues.js';

export const adminRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('preHandler', async (request) => {
    const token = bearerToken(request.headers.authorization);
    if (!token) throw new ApiError('UNAUTHORIZED', 'Staff session required.', 401);
    request.staff = await app.verifyStaff(token);
  });

  app.get('/admin/me/venues', async (request) => {
    const rows = await listMembershipsForSubject(app.db, request.staff.subject);
    return {
      subject: request.staff.subject,
      venues: rows.map((row) => ({
        venueId: row.public_id,
        label: row.label,
        role: row.role,
        publisherId: row.publisher_id,
        draftVersion: row.draft_version,
        currentRevision: row.current_revision ?? 0,
      })),
    };
  });

  app.get<{ Params: { venueId: string } }>('/admin/venues/:venueId/draft', async (request, reply) => {
    const membership = await requireMembership(
      app.db,
      request.staff.subject,
      request.params.venueId,
      'viewer',
    );
    const draft = await getDraft(app.db, membership.venueId);
    if (!draft) throw new ApiError('NOT_FOUND', 'Draft not found.', 404);
    const current = await getCurrentPublication(app.db, membership.venueId);
    const etag = draftEtag(membership.publicId, draft.draft_version);
    reply.header('ETag', etag);
    return {
      venueId: membership.publicId,
      draftVersion: draft.draft_version,
      etag,
      currentPublishedRevision: current?.revision ?? 0,
      document: draft.document,
      updatedBy: draft.updated_by,
      updatedAt: draft.updated_at.toISOString(),
    };
  });

  app.put<{ Params: { venueId: string }; Body: { document?: unknown } }>(
    '/admin/venues/:venueId/draft',
    async (request, reply) => {
      const membership = await requireMembership(
        app.db,
        request.staff.subject,
        request.params.venueId,
        'editor',
      );
      const ifMatch = parseIfMatch(request.headers['if-match']);
      if (!ifMatch) {
        throw new ApiError('PRECONDITION_REQUIRED', 'If-Match draft ETag is required.', 428);
      }
      const venue = await getVenueByPublicId(app.db, membership.publicId);
      if (!venue) throw new ApiError('NOT_FOUND', 'Venue not found.', 404);
      const currentDraft = await getDraft(app.db, venue.id);
      if (!currentDraft) throw new ApiError('NOT_FOUND', 'Draft not found.', 404);
      const expected = draftEtag(venue.public_id, currentDraft.draft_version);
      if (!etagMatches(ifMatch, expected)) {
        throw new ApiError('PRECONDITION_FAILED', 'The draft changed. Reload before saving.', 412);
      }
      if (!request.body || typeof request.body !== 'object' || !('document' in request.body)) {
        throw new ApiError('BAD_REQUEST', 'Request body must include document.', 400);
      }

      const saved = await withTransaction(app.db, (client) =>
        saveDraft({
          client,
          venue,
          authSubject: request.staff.subject,
          expectedVersion: currentDraft.draft_version,
          document: request.body.document,
        }),
      );
      const etag = draftEtag(venue.public_id, saved.draftVersion);
      reply.header('ETag', etag);
      return {
        venueId: venue.public_id,
        draftVersion: saved.draftVersion,
        etag,
        document: saved.document,
      };
    },
  );

  app.post<{
    Params: { venueId: string };
    Body: {
      draftVersion?: number;
      expectedPublishedRevision?: number;
      changeSummary?: string;
    };
  }>('/admin/venues/:venueId/publish', async (request, reply) => {
    const membership = await requireMembership(
      app.db,
      request.staff.subject,
      request.params.venueId,
      'publisher',
    );
    const idempotencyKey = request.headers['idempotency-key'];
    if (typeof idempotencyKey !== 'string' || idempotencyKey.trim().length === 0) {
      throw new ApiError('BAD_REQUEST', 'Idempotency-Key header is required.', 400);
    }
    const body = request.body ?? {};
    const draftVersion = body.draftVersion;
    const expectedPublishedRevision = body.expectedPublishedRevision;
    const changeSummary = body.changeSummary;
    if (
      typeof draftVersion !== 'number' ||
      !Number.isInteger(draftVersion) ||
      draftVersion < 1 ||
      typeof expectedPublishedRevision !== 'number' ||
      !Number.isInteger(expectedPublishedRevision) ||
      expectedPublishedRevision < 0 ||
      typeof changeSummary !== 'string'
    ) {
      throw new ApiError(
        'BAD_REQUEST',
        'Publish body requires draftVersion, expectedPublishedRevision, and changeSummary.',
        400,
      );
    }

    const venue = await getVenueByPublicId(app.db, membership.publicId);
    if (!venue) throw new ApiError('NOT_FOUND', 'Venue not found.', 404);

    const publishedAt = app.now().toISOString();
    const outcome = await withTransaction(app.db, (client) =>
      publishDraft({
        client,
        venue,
        authSubject: request.staff.subject,
        idempotencyKey: idempotencyKey.trim(),
        input: {
          draftVersion,
          expectedPublishedRevision,
          changeSummary,
        },
        publishedAt,
        snapshotEtag: (revision) => snapshotEtag(venue.public_id, revision),
      }),
    );

    reply.header('ETag', outcome.result.etag);
    return reply.code(outcome.responseStatus).send({
      venueId: venue.public_id,
      ...outcome.result,
      reused: outcome.reused,
    });
  });

  app.get<{ Params: { venueId: string; key: string } }>(
    '/admin/venues/:venueId/publication-requests/:key',
    async (request) => {
      const membership = await requireMembership(
        app.db,
        request.staff.subject,
        request.params.venueId,
        'publisher',
      );
      const result = await app.db.query<{
        status: string;
        request_hash: string;
        response_status: number | null;
        response_body: unknown;
        error_code: string | null;
        created_at: Date;
        completed_at: Date | null;
      }>(
        `SELECT status, request_hash, response_status, response_body, error_code, created_at, completed_at
         FROM publication_requests
         WHERE venue_id = $1 AND auth_subject = $2 AND idempotency_key = $3`,
        [membership.venueId, request.staff.subject, request.params.key],
      );
      const row = result.rows[0];
      if (!row) throw new ApiError('NOT_FOUND', 'Publication request not found.', 404);
      return {
        venueId: membership.publicId,
        idempotencyKey: request.params.key,
        status: row.status,
        responseStatus: row.response_status,
        responseBody: row.response_body,
        errorCode: row.error_code,
        createdAt: row.created_at.toISOString(),
        completedAt: row.completed_at?.toISOString() ?? null,
      };
    },
  );

  app.get<{ Params: { venueId: string } }>('/admin/venues/:venueId/history', async (request) => {
    const membership = await requireMembership(
      app.db,
      request.staff.subject,
      request.params.venueId,
      'viewer',
    );
    const history = await listHistory(app.db, membership.venueId);
    return {
      venueId: membership.publicId,
      publications: history.publications.map((row) => ({
        revision: row.revision,
        publishedAt: row.published_at.toISOString(),
        publishedBy: row.published_by,
        changeSummary: row.change_summary,
        contentHash: row.content_hash,
      })),
      auditEvents: history.auditEvents.map((row) => ({
        id: row.id,
        actorSubject: row.actor_subject,
        operation: row.operation,
        draftVersion: row.draft_version,
        publishedRevision: row.published_revision,
        createdAt: row.created_at.toISOString(),
      })),
    };
  });
};
