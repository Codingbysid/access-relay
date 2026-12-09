-- AccessRelay M2 schema. Apply with apps/api db:migrate.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS schema_migrations (
  id TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  public_id TEXT NOT NULL UNIQUE,
  publisher_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  label TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  data_mode TEXT NOT NULL CHECK (data_mode IN ('demo', 'operator_reported')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (publisher_id, slug)
);

CREATE TABLE publisher_origins (
  origin TEXT PRIMARY KEY,
  publisher_id TEXT NOT NULL
);

CREATE TABLE venue_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_subject TEXT NOT NULL,
  venue_id UUID NOT NULL REFERENCES venues (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('viewer', 'editor', 'publisher')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (auth_subject, venue_id)
);

CREATE TABLE venue_drafts (
  venue_id UUID PRIMARY KEY REFERENCES venues (id) ON DELETE CASCADE,
  draft_version INTEGER NOT NULL CHECK (draft_version >= 1),
  document JSONB NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE venue_publications (
  venue_id UUID NOT NULL REFERENCES venues (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  snapshot JSONB NOT NULL,
  content_hash TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  published_by TEXT NOT NULL,
  change_summary TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (venue_id, revision)
);

CREATE TABLE venue_current (
  venue_id UUID PRIMARY KEY REFERENCES venues (id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  FOREIGN KEY (venue_id, revision) REFERENCES venue_publications (venue_id, revision)
);

CREATE TABLE publication_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues (id) ON DELETE CASCADE,
  auth_subject TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'failed')),
  response_status INTEGER,
  response_body JSONB,
  error_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ,
  UNIQUE (venue_id, auth_subject, idempotency_key)
);

CREATE TABLE audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues (id) ON DELETE CASCADE,
  actor_subject TEXT NOT NULL,
  operation TEXT NOT NULL,
  draft_version INTEGER,
  published_revision INTEGER,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE inference_budgets (
  bucket_id TEXT PRIMARY KEY,
  reserved_tokens BIGINT NOT NULL DEFAULT 0,
  settled_tokens BIGINT NOT NULL DEFAULT 0,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX venue_memberships_venue_idx ON venue_memberships (venue_id);
CREATE INDEX venue_publications_venue_idx ON venue_publications (venue_id);
CREATE INDEX audit_events_venue_idx ON audit_events (venue_id, created_at DESC);
CREATE INDEX venues_publisher_idx ON venues (publisher_id);
