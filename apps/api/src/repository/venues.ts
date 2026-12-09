import type { AccessSnapshot } from '@accessrelay/contracts';
import type { Db, DbClient } from '../db.js';
import type { DraftDocument } from '../domain/draft.js';

export type VenueRow = {
  id: string;
  public_id: string;
  publisher_id: string;
  slug: string;
  label: string;
  time_zone: string;
  data_mode: AccessSnapshot['dataMode'];
};

export type DraftRow = {
  venue_id: string;
  draft_version: number;
  document: DraftDocument;
  updated_by: string;
  updated_at: Date;
};

export type PublicationRow = {
  venue_id: string;
  revision: number;
  snapshot: AccessSnapshot;
  content_hash: string;
  published_at: Date;
  published_by: string;
  change_summary: string;
};

export async function getVenueByPublicId(
  db: Db | DbClient,
  publicId: string,
): Promise<VenueRow | undefined> {
  const result = await db.query<VenueRow>(
    `SELECT id, public_id, publisher_id, slug, label, time_zone, data_mode
     FROM venues WHERE public_id = $1`,
    [publicId],
  );
  return result.rows[0];
}

export async function listPublisherVenues(db: Db | DbClient, publisherId: string) {
  const result = await db.query<{
    public_id: string;
    label: string;
    slug: string;
    data_mode: string;
    revision: number | null;
    published_at: Date | null;
  }>(
    `SELECT v.public_id, v.label, v.slug, v.data_mode, c.revision, p.published_at
     FROM venues v
     LEFT JOIN venue_current c ON c.venue_id = v.id
     LEFT JOIN venue_publications p ON p.venue_id = v.id AND p.revision = c.revision
     WHERE v.publisher_id = $1
     ORDER BY v.public_id ASC`,
    [publisherId],
  );
  return result.rows;
}

export async function listMembershipsForSubject(db: Db | DbClient, authSubject: string) {
  const result = await db.query<{
    public_id: string;
    label: string;
    role: string;
    publisher_id: string;
    draft_version: number | null;
    current_revision: number | null;
  }>(
    `SELECT v.public_id, v.label, m.role, v.publisher_id, d.draft_version, c.revision AS current_revision
     FROM venue_memberships m
     JOIN venues v ON v.id = m.venue_id
     LEFT JOIN venue_drafts d ON d.venue_id = v.id
     LEFT JOIN venue_current c ON c.venue_id = v.id
     WHERE m.auth_subject = $1
     ORDER BY v.public_id ASC`,
    [authSubject],
  );
  return result.rows;
}

export async function getDraft(db: Db | DbClient, venueId: string): Promise<DraftRow | undefined> {
  const result = await db.query<DraftRow>(
    `SELECT venue_id, draft_version, document, updated_by, updated_at
     FROM venue_drafts WHERE venue_id = $1`,
    [venueId],
  );
  return result.rows[0];
}

export async function getCurrentPublication(
  db: Db | DbClient,
  venueId: string,
): Promise<PublicationRow | undefined> {
  const result = await db.query<PublicationRow>(
    `SELECT p.venue_id, p.revision, p.snapshot, p.content_hash, p.published_at, p.published_by, p.change_summary
     FROM venue_current c
     JOIN venue_publications p ON p.venue_id = c.venue_id AND p.revision = c.revision
     WHERE c.venue_id = $1`,
    [venueId],
  );
  return result.rows[0];
}

export async function getPublicationRevision(
  db: Db | DbClient,
  venueId: string,
  revision: number,
): Promise<PublicationRow | undefined> {
  const result = await db.query<PublicationRow>(
    `SELECT venue_id, revision, snapshot, content_hash, published_at, published_by, change_summary
     FROM venue_publications
     WHERE venue_id = $1 AND revision = $2`,
    [venueId, revision],
  );
  return result.rows[0];
}

export async function listHistory(db: Db | DbClient, venueId: string) {
  const publications = await db.query<{
    revision: number;
    published_at: Date;
    published_by: string;
    change_summary: string;
    content_hash: string;
  }>(
    `SELECT revision, published_at, published_by, change_summary, content_hash
     FROM venue_publications
     WHERE venue_id = $1
     ORDER BY revision DESC`,
    [venueId],
  );
  const audits = await db.query<{
    id: string;
    actor_subject: string;
    operation: string;
    draft_version: number | null;
    published_revision: number | null;
    created_at: Date;
  }>(
    `SELECT id, actor_subject, operation, draft_version, published_revision, created_at
     FROM audit_events
     WHERE venue_id = $1
     ORDER BY created_at DESC
     LIMIT 100`,
    [venueId],
  );
  return {
    publications: publications.rows,
    auditEvents: audits.rows,
  };
}
