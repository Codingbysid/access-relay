# M2 decision: local Postgres and staff auth

Implemented on 8 December 2026.

## Database

Local PostgreSQL 17 is installed via Homebrew and running as `postgresql@17`. Development and integration databases:

- `accessrelay_dev`
- `accessrelay_test`

Seed scripts refuse remote-looking `DATABASE_URL` values unless `SEED_ALLOW_REMOTE=true`. Existing demo venues are not overwritten unless `SEED_ALLOW_OVERWRITE=true`.

## Auth

Staff bearer tokens are verified with `jose` against the project JWKS at `/auth/v1/.well-known/jwks.json` (ES256). Issuer and audience are checked. `sb_secret_*`, `sb_publishable_*`, and `service_role` tokens are rejected as staff sessions.

Local integration tests may use `ALLOW_TEST_AUTH=true` with `Authorization: Bearer test:<subject>`. That mode is refused when `NODE_ENV=production`.

Membership roles are loaded from `venue_memberships` on every staff operation. Café operators cannot read or write museum drafts.

## Out of scope for M2

Funded inference (`/demo/session`, `/inference/v1/chat/completions`) returns 501 until M5. Browser agent networks and peer bridges remain M3.
