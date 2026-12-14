# AccessRelay

**Plan an outing using access facts published by the venues themselves.**

AccessRelay is an open-source application for the Open Agentic Web Challenge. It helps wheelchair users compare their requirements with public venue information, identify what still needs confirming, and revise an outing when a venue's facts change.

## Try It

- **Real-venue planner (start here):** [coordinator-peach.vercel.app](https://coordinator-peach.vercel.app). Enter an area, add real venues (Google Places search, or paste any venue's official website), set dates and access needs, approve research, then review per-need findings, draft staff emails and export.
- **Multi-origin agent demo:** [coordinator-peach.vercel.app/?demo=1](https://coordinator-peach.vercel.app/?demo=1) runs the cross-origin peer-agent walkthrough against **demonstration** venues.
- **Demo publishers:** [museum staff editor](https://museum-five-sable.vercel.app/staff), [café publisher origin](https://cafes-steel.vercel.app).
- **API (Cloud Run):** [health check](https://access-relay-962205274260.asia-south1.run.app/api/v1/health/live) · [sample public snapshot](https://access-relay-962205274260.asia-south1.run.app/api/v1/venues/museum-demo/snapshot)

> **Demo data notice:** `museum-demo`, `cafe-riverside` and `cafe-market` are demonstration publishers operated for this prototype. They are not independently audited physical venues. Only the `?demo=1` workspace uses them.

## How the Real-Venue Planner Works

1. **Destination and stops:** The visitor names an area and adds up to 8 stops. Place search sends the area (or, only if the visitor shares their location, coordinates rounded to about 1 km) as a location bias. A brand-wide homepage website is flagged instead of being treated as branch-specific.
2. **Dates and needs:** Per-stop visit windows and access needs (Required / Preference / I don't know) stay in the browser. Free-text notes are kept as **unassessed notes** and are never keyword-matched against venue text.
3. **Consent and research:** After consent, only public identifiers (website URL, Place ID, venue name, visit date) go to the research API. Extraction is labelled honestly: **AI grounded**, **Keyword fallback**, or **AI off**. Each finding carries its quote and source.
4. **Derived decisions:** Verdicts are recomputed from the current needs, visit dates and stored public evidence with the deterministic three-state engine, so editing needs or dates updates the results immediately. A changed visit date or branch marks time-sensitive evidence as needing a refresh.
5. **Staff email drafts:** Drafts are never sent automatically. Personal details are opt-in. Hand edits are never overwritten when assessments change.
6. **Save and export:** Outings are saved in this browser only. Exports (JSON, TXT) list actionable questions for venue staff, warn before including personal requirements, and offer a redacted option.

Missing information always remains **unknown**. AccessRelay does not infer doorway measurements from photographs or equate a generic accessibility label with suitability. Google Places listing flags are shown as listing flags, attributed to the specific feature and branch, never as measurements.

## How the Multi-Origin Demo Works

1. **Local requirements:** Structured requirements stay in the visitor's browser tab by default.
2. **Exact-origin consent:** The coordinator prompts before contacting each participating venue origin (`museum` or `cafes`).
3. **Peer action bridges:** Approved venue origins expose manifests, agent networks, and read-only `nsdeploy-actions-v1` bridges.
4. **Structured public facts:** Venue snapshots are fetched through read actions (`get_access_snapshot`, `get_visit_options`, `get_publisher_venues`).
5. **Deterministic three-state checks:** `@accessrelay/access-engine` evaluates each visit option as **Meets**, **Unknown** (needs confirmation), or **Conflicts**, with fact provenance and timestamps.
6. **Live revision diffs:** Refreshing after a venue publishes a change highlights what changed and surfaces meeting alternatives (such as a ground-floor entrance during a lift outage).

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
| `db/migrations` | PostgreSQL schema migrations |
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
| [VALIDATION.md](VALIDATION.md) | Field evidence: 3 planner + 2 staff walkthroughs; demo data labeled; illustrative image pack (not a physical audit) in [`docs/validation/`](docs/validation/) |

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

Latest local run (2026-12-14, branch `main`):

- `pnpm typecheck`: 7 packages/apps pass (`tsc --noEmit`)
- `pnpm test`: **341** Vitest unit tests pass across **35** files
- `pnpm test:integration`: **37** PostgreSQL integration tests pass across **4** files (local PostgreSQL)
- `CI=1 pnpm test:e2e`: **20** Chromium Playwright E2E tests pass across 4 spec files. E2E uses **stubbed network fixtures**: these run the built planner against **stubbed** network responses (Places, research API, funded session and model gateway), so they prove browser behaviour and the runtime wiring, **not** live production services.
- `pnpm agents:check`: 11 vendored upstream checksums matched; 4 runtime patches recorded
- `pnpm build`: exits 0

Live production checks (real Gemini, Cloud Run, partner origins) are **not** part of this suite.

### Partner validation (`check_partner.mjs`)

The official validator from `cognizant-ai-labs/agentic-web` (vendored at `vendor/agentic-web/skills/agentify-website/scripts/check_partner.mjs`) was run on 2026-12-14 against the three live Vercel origins. The command takes the partner network URL, which ends in the network name (no `.network.json`). All three exited `0` and printed `OK: … can be called from other sites.` Output is verbatim:

<details><summary><code>https://coordinator-peach.vercel.app/accessrelay_planner</code> — OK (exit 0)</summary>

```text
$ node check_partner.mjs https://coordinator-peach.vercel.app/accessrelay_planner
Partner network: https://coordinator-peach.vercel.app/accessrelay_planner
Caller origin: any site. Pass --origin <this site's origin> to check yours.
Read: https://coordinator-peach.vercel.app/agent-manifest.json (200)
Read: https://coordinator-peach.vercel.app/accessrelay_planner.network.json (200)
Read: https://coordinator-peach.vercel.app/links.json (200)
Read: https://coordinator-peach.vercel.app/bridge/action-bridge.html (200)
Read: https://coordinator-peach.vercel.app/runtime/action-bridge.js (200)
Read: https://coordinator-peach.vercel.app/bridge/agent-manifest.json (200)
Read: https://coordinator-peach.vercel.app/bridge/bridge-actions.js (200)

What the partner's network can reach. It runs in this site's visitor's browser, on the visitor's key, and its instructions read every request.
Its bridge loads https://coordinator-peach.vercel.app/bridge/bridge-actions.js. The partner's agents get the reads in it that list this site's origin or "*" in callerOrigins and are in the partner's actions.agentTools. Each runs in a hidden frame on the partner's origin.
Its front agent's instructions start: "You are the assistant on the AccessRelay Planner website. You help visitors collect published venue access facts from approved partners."
It runs on the visitor's model, or else this site's front-agent model, within this site's step limit. Below are the models it names:
  - outing_coordinator (front agent): model gemini-3.8-flash, max_steps 10
      nothing beyond the partner's own agents
  - venue_researcher: model gemini-3.8-flash, max_steps 10
      partner network https://museum-five-sable.vercel.app/museum_access (asks the visitor first)
      partner network https://cafes-steel.vercel.app/cafe_access (asks the visitor first)
  links.json: none

A site that calls this network adds:
  allowed_peers in agent-manifest.json: "https://coordinator-peach.vercel.app"
  tools of the calling agent: "https://coordinator-peach.vercel.app/accessrelay_planner"
  link_labels in the .hocon: "https://coordinator-peach.vercel.app/accessrelay_planner": "AccessRelay Planner" (suggested; write your own)
  Tool name the model sees: accessrelay_planner

OK: https://coordinator-peach.vercel.app/accessrelay_planner can be called from other sites.

```

</details>

<details><summary><code>https://museum-five-sable.vercel.app/museum_access</code> — OK (exit 0)</summary>

```text
$ node check_partner.mjs https://museum-five-sable.vercel.app/museum_access
Partner network: https://museum-five-sable.vercel.app/museum_access
Caller origin: any site. Pass --origin <this site's origin> to check yours.
Read: https://museum-five-sable.vercel.app/agent-manifest.json (200)
Read: https://museum-five-sable.vercel.app/museum_access.network.json (200)
Read: https://museum-five-sable.vercel.app/links.json (200)
Read: https://museum-five-sable.vercel.app/bridge/action-bridge.html (200)
Read: https://museum-five-sable.vercel.app/runtime/action-bridge.js (200)
Read: https://museum-five-sable.vercel.app/bridge/agent-manifest.json (200)
Read: https://museum-five-sable.vercel.app/bridge/bridge-actions.js (200)

What the partner's network can reach. It runs in this site's visitor's browser, on the visitor's key, and its instructions read every request.
Its bridge loads https://museum-five-sable.vercel.app/bridge/bridge-actions.js. The partner's agents get the reads in it that list this site's origin or "*" in callerOrigins and are in the partner's actions.agentTools. Each runs in a hidden frame on the partner's origin.
Its front agent's instructions start: "You are the assistant on the AccessRelay Museum website. You publish public access facts for demonstration museum venues."
It runs on the visitor's model, or else this site's front-agent model, within this site's step limit. Below are the models it names:
  - museum_access_assistant (front agent): model gemini-3.8-flash, max_steps 8
      nothing beyond the partner's own agents
  - museum_fact_reader: model gemini-3.8-flash, max_steps 8
      nothing beyond the partner's own agents
  links.json: none

A site that calls this network adds:
  allowed_peers in agent-manifest.json: "https://museum-five-sable.vercel.app"
  tools of the calling agent: "https://museum-five-sable.vercel.app/museum_access"
  link_labels in the .hocon: "https://museum-five-sable.vercel.app/museum_access": "AccessRelay Museum Assistant" (suggested; write your own)
  Tool name the model sees: museum_access

OK: https://museum-five-sable.vercel.app/museum_access can be called from other sites.

```

</details>

<details><summary><code>https://cafes-steel.vercel.app/cafe_access</code> — OK (exit 0)</summary>

```text
$ node check_partner.mjs https://cafes-steel.vercel.app/cafe_access
Partner network: https://cafes-steel.vercel.app/cafe_access
Caller origin: any site. Pass --origin <this site's origin> to check yours.
Read: https://cafes-steel.vercel.app/agent-manifest.json (200)
Read: https://cafes-steel.vercel.app/cafe_access.network.json (200)
Read: https://cafes-steel.vercel.app/links.json (200)
Read: https://cafes-steel.vercel.app/bridge/action-bridge.html (200)
Read: https://cafes-steel.vercel.app/runtime/action-bridge.js (200)
Read: https://cafes-steel.vercel.app/bridge/agent-manifest.json (200)
Read: https://cafes-steel.vercel.app/bridge/bridge-actions.js (200)

What the partner's network can reach. It runs in this site's visitor's browser, on the visitor's key, and its instructions read every request.
Its bridge loads https://cafes-steel.vercel.app/bridge/bridge-actions.js. The partner's agents get the reads in it that list this site's origin or "*" in callerOrigins and are in the partner's actions.agentTools. Each runs in a hidden frame on the partner's origin.
Its front agent's instructions start: "You are the assistant on the AccessRelay Cafés website. You publish public access facts for two demonstration café branches."
It runs on the visitor's model, or else this site's front-agent model, within this site's step limit. Below are the models it names:
  - cafe_access_assistant (front agent): model gemini-3.8-flash, max_steps 8
      nothing beyond the partner's own agents
  - cafe_fact_reader: model gemini-3.8-flash, max_steps 8
      nothing beyond the partner's own agents
  links.json: none

A site that calls this network adds:
  allowed_peers in agent-manifest.json: "https://cafes-steel.vercel.app"
  tools of the calling agent: "https://cafes-steel.vercel.app/cafe_access"
  link_labels in the .hocon: "https://cafes-steel.vercel.app/cafe_access": "AccessRelay Cafés Assistant" (suggested; write your own)
  Tool name the model sees: cafe_access

OK: https://cafes-steel.vercel.app/cafe_access can be called from other sites.
```

</details>

This checks each origin's published manifest, network file, `links.json` and action bridge as a calling browser reads them. It is not a live cross-author call and does not run the models.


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
- [x] Builder-facilitated walkthroughs logged in [VALIDATION.md](VALIDATION.md). The image pack in [`docs/validation/`](docs/validation/) is illustrative with unverified provenance (see [CREDITS.md](docs/validation/CREDITS.md)) and is **not** a physical audit; a live operator publish is still separate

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
