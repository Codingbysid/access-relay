-- Metered Google Places calls. Counts only; no Place content is stored.

CREATE TABLE IF NOT EXISTS places_budgets (
  bucket_id TEXT PRIMARY KEY,
  hit_count INTEGER NOT NULL DEFAULT 0 CHECK (hit_count >= 0),
  reset_at TIMESTAMPTZ NOT NULL
);
