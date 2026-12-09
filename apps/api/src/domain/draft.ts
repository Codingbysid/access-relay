import {
  validateAccessSnapshot,
  type AccessSnapshot,
} from '@accessrelay/contracts';
import { ApiError } from '../errors.js';

export type DraftDocument = Omit<AccessSnapshot, 'revision' | 'publishedAt'> & {
  revision?: number;
  publishedAt?: string;
};

export function validateDraftDocument(
  input: unknown,
  expectedPublicVenueId: string,
  expectedDataMode: AccessSnapshot['dataMode'],
  expectedTimeZone: string,
): DraftDocument {
  if (!input || typeof input !== 'object') {
    throw new ApiError('VALIDATION_FAILED', 'Draft document must be an object.', 400);
  }
  const body = { ...(input as Record<string, unknown>) };
  body.revision = typeof body.revision === 'number' && body.revision >= 1 ? body.revision : 1;
  body.publishedAt =
    typeof body.publishedAt === 'string' && body.publishedAt.length > 0
      ? body.publishedAt
      : '1970-01-01T00:00:00.000Z';

  const result = validateAccessSnapshot(body);
  if (!result.ok) {
    throw new ApiError('VALIDATION_FAILED', 'Draft failed schema validation.', 400, result.issues);
  }

  const snapshot = result.value;
  if (snapshot.venueId !== expectedPublicVenueId) {
    throw new ApiError('VALIDATION_FAILED', 'Draft venueId must match the venue.', 400);
  }
  if (snapshot.dataMode !== expectedDataMode) {
    throw new ApiError('VALIDATION_FAILED', 'Draft dataMode must match the venue.', 400);
  }
  if (snapshot.timeZone !== expectedTimeZone) {
    throw new ApiError('VALIDATION_FAILED', 'Draft timeZone must match the venue.', 400);
  }

  const { revision: _revision, publishedAt: _publishedAt, ...document } = snapshot;
  return document;
}

export function buildPublishedSnapshot(
  document: DraftDocument,
  publicVenueId: string,
  revision: number,
  publishedAt: string,
): AccessSnapshot {
  const candidate: AccessSnapshot = {
    ...document,
    venueId: publicVenueId,
    revision,
    publishedAt,
  };
  const result = validateAccessSnapshot(candidate);
  if (!result.ok) {
    throw new ApiError('VALIDATION_FAILED', 'Published snapshot failed validation.', 400, result.issues);
  }
  return result.value;
}

export function publicSnapshotProjection(snapshot: AccessSnapshot): AccessSnapshot {
  // Explicit projection: never attach staff fields.
  return {
    schemaVersion: snapshot.schemaVersion,
    venueId: snapshot.venueId,
    revision: snapshot.revision,
    publishedAt: snapshot.publishedAt,
    dataMode: snapshot.dataMode,
    timeZone: snapshot.timeZone,
    facts: snapshot.facts,
    nodes: snapshot.nodes,
    segments: snapshot.segments,
    paths: snapshot.paths,
    visitOptions: snapshot.visitOptions,
    pathInventoryComplete: snapshot.pathInventoryComplete,
  };
}
