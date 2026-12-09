import type { AccessSnapshot } from '@accessrelay/contracts';
import type { DbClient } from '../db.js';
import { ApiError } from '../errors.js';
import { contentHash } from '../hash.js';
import {
  buildPublishedSnapshot,
  type DraftDocument,
  validateDraftDocument,
} from './draft.js';
import type { VenueRow } from '../repository/venues.js';

export type PublishInput = {
  draftVersion: number;
  expectedPublishedRevision: number;
  changeSummary: string;
};

export type PublishResult = {
  revision: number;
  etag: string;
  publishedAt: string;
  contentHash: string;
};

function requestHash(input: PublishInput): string {
  return contentHash(input);
}

export async function saveDraft(params: {
  client: DbClient;
  venue: VenueRow;
  authSubject: string;
  expectedVersion: number;
  document: unknown;
}): Promise<{ draftVersion: number; document: DraftDocument }> {
  const validated = validateDraftDocument(
    params.document,
    params.venue.public_id,
    params.venue.data_mode,
    params.venue.time_zone,
  );

  const updated = await params.client.query<{ draft_version: number; document: DraftDocument }>(
    `UPDATE venue_drafts
     SET draft_version = draft_version + 1,
         document = $2::jsonb,
         updated_by = $3,
         updated_at = now()
     WHERE venue_id = $1 AND draft_version = $4
     RETURNING draft_version, document`,
    [params.venue.id, JSON.stringify(validated), params.authSubject, params.expectedVersion],
  );
  const row = updated.rows[0];
  if (!row) {
    throw new ApiError('PRECONDITION_FAILED', 'The draft changed. Reload before saving.', 412);
  }

  await params.client.query(
    `INSERT INTO audit_events (venue_id, actor_subject, operation, draft_version, detail)
     VALUES ($1, $2, 'draft_saved', $3, $4::jsonb)`,
    [
      params.venue.id,
      params.authSubject,
      row.draft_version,
      JSON.stringify({ previousVersion: params.expectedVersion }),
    ],
  );

  return { draftVersion: row.draft_version, document: row.document };
}

export async function publishDraft(params: {
  client: DbClient;
  venue: VenueRow;
  authSubject: string;
  idempotencyKey: string;
  input: PublishInput;
  publishedAt: string;
  snapshotEtag: (revision: number) => string;
}): Promise<{ reused: boolean; result: PublishResult; responseStatus: number }> {
  const hash = requestHash(params.input);

  const existing = await params.client.query<{
    request_hash: string;
    status: string;
    response_status: number | null;
    response_body: PublishResult | null;
  }>(
    `SELECT request_hash, status, response_status, response_body
     FROM publication_requests
     WHERE venue_id = $1 AND auth_subject = $2 AND idempotency_key = $3
     FOR UPDATE`,
    [params.venue.id, params.authSubject, params.idempotencyKey],
  );

  const prior = existing.rows[0];
  if (prior) {
    if (prior.request_hash !== hash) {
      throw new ApiError(
        'IDEMPOTENCY_CONFLICT',
        'This idempotency key was already used with a different request body.',
        409,
      );
    }
    if (prior.status === 'completed' && prior.response_body && prior.response_status) {
      return {
        reused: true,
        result: prior.response_body,
        responseStatus: prior.response_status,
      };
    }
    if (prior.status === 'in_progress') {
      throw new ApiError(
        'CONFLICT',
        'A publication with this idempotency key is still in progress.',
        409,
      );
    }
    await params.client.query(
      `UPDATE publication_requests
       SET status = 'in_progress', response_status = NULL, response_body = NULL, error_code = NULL, completed_at = NULL
       WHERE venue_id = $1 AND auth_subject = $2 AND idempotency_key = $3`,
      [params.venue.id, params.authSubject, params.idempotencyKey],
    );
  } else {
    await params.client.query(
      `INSERT INTO publication_requests
         (venue_id, auth_subject, idempotency_key, request_hash, status)
       VALUES ($1, $2, $3, $4, 'in_progress')`,
      [params.venue.id, params.authSubject, params.idempotencyKey, hash],
    );
  }

  await params.client.query(`SELECT id FROM venues WHERE id = $1 FOR UPDATE`, [params.venue.id]);
  const draftLock = await params.client.query<{
    draft_version: number;
    document: DraftDocument;
  }>(
    `SELECT draft_version, document FROM venue_drafts WHERE venue_id = $1 FOR UPDATE`,
    [params.venue.id],
  );
  const draft = draftLock.rows[0];
  if (!draft) throw new ApiError('NOT_FOUND', 'Draft not found.', 404);
  if (draft.draft_version !== params.input.draftVersion) {
    throw new ApiError('REVISION_CONFLICT', 'The draft changed. Reload before publishing.', 409);
  }

  const currentLock = await params.client.query<{ revision: number }>(
    `SELECT revision FROM venue_current WHERE venue_id = $1 FOR UPDATE`,
    [params.venue.id],
  );
  const currentRevision = currentLock.rows[0]?.revision ?? 0;
  if (currentRevision !== params.input.expectedPublishedRevision) {
    throw new ApiError(
      'REVISION_CONFLICT',
      'The published revision changed. Reload before publishing.',
      409,
    );
  }

  const nextRevision = currentRevision + 1;
  const snapshot = buildPublishedSnapshot(
    draft.document,
    params.venue.public_id,
    nextRevision,
    params.publishedAt,
  );
  const hashValue = contentHash(snapshot);

  await params.client.query(
    `INSERT INTO venue_publications
       (venue_id, revision, snapshot, content_hash, published_at, published_by, change_summary)
     VALUES ($1, $2, $3::jsonb, $4, $5::timestamptz, $6, $7)`,
    [
      params.venue.id,
      nextRevision,
      JSON.stringify(snapshot),
      hashValue,
      params.publishedAt,
      params.authSubject,
      params.input.changeSummary,
    ],
  );

  if (currentRevision === 0) {
    await params.client.query(
      `INSERT INTO venue_current (venue_id, revision) VALUES ($1, $2)`,
      [params.venue.id, nextRevision],
    );
  } else {
    await params.client.query(
      `UPDATE venue_current SET revision = $2 WHERE venue_id = $1`,
      [params.venue.id, nextRevision],
    );
  }

  await params.client.query(
    `INSERT INTO audit_events
       (venue_id, actor_subject, operation, draft_version, published_revision, detail)
     VALUES ($1, $2, 'published', $3, $4, $5::jsonb)`,
    [
      params.venue.id,
      params.authSubject,
      draft.draft_version,
      nextRevision,
      JSON.stringify({
        changeSummary: params.input.changeSummary,
        contentHash: hashValue,
      }),
    ],
  );

  const result: PublishResult = {
    revision: nextRevision,
    etag: params.snapshotEtag(nextRevision),
    publishedAt: params.publishedAt,
    contentHash: hashValue,
  };

  await params.client.query(
    `UPDATE publication_requests
     SET status = 'completed',
         response_status = 200,
         response_body = $4::jsonb,
         completed_at = now()
     WHERE venue_id = $1 AND auth_subject = $2 AND idempotency_key = $3`,
    [params.venue.id, params.authSubject, params.idempotencyKey, JSON.stringify(result)],
  );

  return { reused: false, result, responseStatus: 200 };
}

export function asAccessSnapshot(value: unknown): AccessSnapshot {
  return value as AccessSnapshot;
}
