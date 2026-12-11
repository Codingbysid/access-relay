# AccessRelay

**Plan an outing using access facts published by the venues themselves.**

AccessRelay is an open-source application for the Open Agentic Web Challenge. It helps wheelchair users compare their requirements with public venue information, identify what still needs confirming, and revise an outing when a venue's facts change.

## Live Demo

- **Coordinator planner:** [coordinator-peach.vercel.app](https://coordinator-peach.vercel.app)
- **Museum origin & staff editor:** [museum-five-sable.vercel.app/staff](https://museum-five-sable.vercel.app/staff)
- **Café publisher origin:** [cafes-steel.vercel.app](https://cafes-steel.vercel.app)
- **Venue & Funded Inference API (Cloud Run):** [access-relay-962205274260.asia-south1.run.app](https://access-relay-962205274260.asia-south1.run.app/api/v1/health/live) ([sample public snapshot](https://access-relay-962205274260.asia-south1.run.app/api/v1/venues/museum-demo/snapshot))

> **Demo data notice:** All live venues (`museum-demo`, `cafe-riverside`, `cafe-market`) are demonstration publishers operated for this prototype rather than independently audited physical venues.

## How It Works

1. **Local requirements:** Structured requirements stay in the visitor's browser tab by default.
2. **Exact-origin consent:** The coordinator prompts before contacting each participating venue origin (`museum` or `cafes`).
3. **Peer action bridges:** Approved venue origins expose manifests, agent networks, and read-only `nsdeploy-actions-v1` bridges.
4. **Structured public facts:** Venue snapshots are fetched through read actions (`get_access_snapshot`, `get_visit_options`, `get_publisher_venues`).
5. **Deterministic three-state checks:** `@accessrelay/access-engine` evaluates each visit option as **Meets**, **Unknown** (needs confirmation), or **Conflicts**, with fact provenance and timestamps.
6. **Live revision diffs:** Refreshing after a venue publishes a change highlights what changed and surfaces meeting alternatives (such as a ground-floor entrance during a lift outage).

Missing information always remains **unknown**. AccessRelay does not infer doorway measurements from photographs or equate a generic accessibility label with suitability.

## Repository Structure

| Path | Purpose |
| --- | --- |
| `apps/coordinator` | React outing planner, consent modal, local access-engine evaluation, evidence cards, and local export |
| `apps/venue-site` | Staff editor (`Supabase Auth` in production, `test:<subject>` in local dev) for editing lift status & doorway widths and publishing immutable revisions |
| `apps/api` | Fastify API (`PostgreSQL`, optimistic concurrency with `ETag`/`If-Match`, idempotent publishing, and bounded funded-inference gateway) |
| `packages/access-engine` | Pure deterministic three-state compatibility evaluator with freshness and path validation |
| `packages/contracts` | JSON Schema + semantic validators for `RequirementProfile` and `AccessSnapshot` |
| `packages/agent-adapter` | Public research task allowlist, consent gate, run controller, evidence capture, and case-insensitive trace redaction |
| `packages/access-facts-kit` | Reusable schema, checker, starter publisher templates, and fixtures |
| `db/migrations` | PostgreSQL schema migrations (`001_init.sql`, `002_inference_session_runs.sql`) |
| `scripts/` | Upstream agent build/check (`agents-build.mjs`, `agents-check.mjs`), multi-origin local server, and BYOK helper |
| `tests/` | PostgreSQL integration tests (`tests/integration/`) and Playwright E2E tests (`tests/e2e/`) |

## Architecture (short)

```text
Browser planner (coordinator-peach)
  ├─ local RequirementProfile (never sent to peers by default)
  ├─ exact-origin consent → MessageChannel action bridges
  ├─ AccessSnapshot capture → @accessrelay/access-engine (Meets | Unknown | Conflicts)
  └─ Protocol Inspector → manifests / snapshots / evaluate_public_case simulator

Venue origins (museum / cafés)
  ├─ /agent-manifest.json + network.json + /bridge/action-bridge.html
  └─ staff editor → Fastify admin draft/publish → immutable revisions

Cloud Run API
  ├─ public snapshots + visit options
  ├─ Supabase JWT staff auth + memberships
  └─ funded inference gateway with quota + 7-day retention cleanup
```

Privacy guarantee: structured visitor requirements stay in the tab. Deterministic guarantee: assessments come from published facts + `access-engine`, not LLM prose.

## Documentation

| File | Contents |
| --- | --- |
| [PRD.md](PRD.md) | Problem, audience, MVP, user journeys, acceptance criteria, validation, and demonstration plan |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Browser/server boundaries, agent protocol, data contracts, evaluation rules, persistence, security, and deployment |
| [BACKEND_IMPLEMENTATION.md](BACKEND_IMPLEMENTATION.md) | Repository layout, API contracts, auth, transactions, inference limits, and verification |
| [VALIDATION.md](VALIDATION.md) | Field evidence: 3 planner + 2 staff walkthroughs; demo data labeled; local café photo audit in [`docs/validation/`](docs/validation/) |

## Local Development

**Prerequisites:** Node `>=22.0.0`, `pnpm@9.15.0`, and PostgreSQL.

1. Install dependencies:
   ```bash
   pnpm install
   ```
2. Copy `.env.example` to `.env` and set `DATABASE_URL`, `TEST_DATABASE_URL`, and Supabase/LLM settings (`ALLOW_TEST_AUTH=true` is permitted in local dev only).
3. Apply database migrations and seed the demonstration venues (`museum-demo`, `cafe-riverside`, `cafe-market`):
   ```bash
   pnpm db:migrate
   pnpm db:seed:demo
   ```
4. Build vendored agent artifacts and verify checksums/patches:
   ```bash
   pnpm agents:build
   pnpm agents:check
   ```
5. Start services (API + frontends or multi-origin static server):
   ```bash
   pnpm dev
   # or serve built origins at distinct local hostnames:
   pnpm agents:serve
   ```

## Verification & Current Test Status

Latest verified workspace results:

- `pnpm typecheck` — **7/7** workspace packages/apps pass (`tsc --noEmit`)
- `pnpm test` — **102/102** Vitest unit tests pass across **16** files
- `pnpm test:integration` — **23/23** PostgreSQL integration tests pass across **2** files
- `pnpm test:e2e` — **3/3** Chromium Playwright E2E tests pass (`tests/e2e/coordinator.spec.ts`)
- `pnpm agents:check` — **11/11** vendored upstream checksums matched; **3** runtime patches verified
- `pnpm build` — **7/7** workspace builds pass

```bash
pnpm typecheck          # Type-check all workspace packages and apps
pnpm lint               # Workspace lint checks
pnpm test               # Vitest unit tests (contracts, access-engine, adapter, coordinator, venue-site, api)
pnpm test:integration   # PostgreSQL integration tests (API + funded inference gateway)
pnpm test:e2e           # Playwright browser E2E suite (apps/coordinator)
pnpm agents:check       # Verify vendored upstream checksums, patches, and built site artifacts
pnpm build              # Build all workspace libraries and apps
```

## Access Facts Kit Quickstart (`packages/access-facts-kit`)

Use `@accessrelay/access-facts-kit` standalone to validate snapshots and run deterministic three-state checks:

```ts
import { evaluate, validateAccessSnapshot, validateRequirementProfile } from '@accessrelay/access-facts-kit';

const snap = validateAccessSnapshot(snapshotJson);
const req = validateRequirementProfile(profileJson);
if (!snap.ok || !req.ok) throw new Error('Invalid contracts');

const assessments = evaluate(req.value, snap.value, new Date().toISOString());
```

Run the bundled example:

```bash
pnpm --filter @accessrelay/access-facts-kit example:evaluate
```

## Public Interoperability Surface

Every deployed publisher exposes its manifest (`/agent-manifest.json`), resolved network definition, runtime, and public read bridge (`/bridge/action-bridge.html`). Venue actions are `get_access_snapshot`, `get_visit_options`, and `get_publisher_venues`. The coordinator runs peer networks using its active inference configuration; peers never receive its model credential.

Schemas and the Access Facts Kit are AccessRelay extensions. They are not official accessibility standards or additions already adopted by the challenge organizers.

## Privacy and Limitations

- Default structured requirements remain local in the browser tab.
- Browser orchestration does not mean LLM inference stays on the device; optional natural-language/chat turns use the configured model service with disclosure.
- Venue data is attributed publisher evidence, not independent physical verification.
- Operational information can expire; future lift availability requires same-day reconfirmation.
- Travel between venues is **not checked**. The MVP does not provide accessible street routing or guarantee a journey.
- No booking, payment, automatic outreach, diagnosis collection, or background monitoring after the tab closes is included.

## Challenge Submission

Target deadline: **11 January 2027 at 16:00 UTC / 21:30 IST**, subject to the official rules.

- [x] Public working application and conforming artifacts
- [x] Open-source repository with Apache-2.0 license and upstream notices
- [x] Cross-origin browser-agent demonstration
- [ ] Public YouTube video under two minutes explaining the project
- [x] Production walkthrough + local café photo audit logged in [VALIDATION.md](VALIDATION.md) / [`docs/validation/`](docs/validation/) (AI imagery labeled; live operator publish still separate)

## Contributing and License

Start with a reproducible issue or a fixture demonstrating a missing access fact or incorrect comparison. For schema changes, update validation, fixtures, compatibility behavior, and documentation together. Preserve unknowns and avoid unsupported claims about user safety or suitability.

Licensed under **Apache-2.0** (see [LICENSE](LICENSE)). Retain all licenses and notices associated with vendored upstream code under `vendor/`.

## References

- [Open Agentic Web Challenge](https://cognizant-agenticweb.devpost.com/)
- [Official rules](https://cognizant-agenticweb.devpost.com/rules)
- [Pinned specification](https://github.com/cognizant-ai-labs/agentic-web/blob/e56bedda9e6bd6df64532303e0faa45bf86a460e/docs/worldwide_agentic_web_mvp_spec.md)
- [Reference peer linking](https://github.com/cognizant-ai-labs/agentic-web/blob/e56bedda9e6bd6df64532303e0faa45bf86a460e/skills/agentify-website/references/linking.md)
- [AccessAble survey](https://www.accessable.co.uk/articles/accessibility-and-you-survey-results-2023-2024)
- [Euan's Guide survey announcement](https://www.euansguide.com/news/2026-access-survey)
