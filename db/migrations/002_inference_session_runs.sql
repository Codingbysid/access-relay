-- Distinct agent runs counted toward the per-session funded-run quota.
CREATE TABLE inference_session_runs (
  session_id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, run_id)
);

CREATE INDEX inference_session_runs_session_idx ON inference_session_runs (session_id);
