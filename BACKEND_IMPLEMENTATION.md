# AccessRelay — Backend and Architecture Coding Directions

Version: 0.1 • 8 December 2026 • Status: implementation brief

This file is intended to be handed to Cursor, Codex, or another coding agent together with [PRD.md](PRD.md) and [ARCHITECTURE.md](ARCHITECTURE.md). It specifies code to create; the documentation package contains no implemented application or passing application tests.

## 1. Coding-agent brief

Build AccessRelay according to the supplied documents. Begin with a small working slice: publish a venue snapshot, retrieve it through a genuine second-origin agent network, and compare it in the visitor's browser. Preserve unknowns and source evidence throughout.

Use TypeScript for the frontend, API, shared schemas, and deterministic engine. Use React/Vite for pages, Fastify for the API, PostgreSQL for persistence, and Supabase Auth for staff identity. Keep database changes in reviewed SQL migrations. Use Google Cloud Run for the backend and Vercel frontends with same-origin API rewrites.

Do not move agent orchestration into the backend. Do not implement a generic server-side chatbot and present it as browser execution. Do not substitute static animations for peer-network execution. A deterministic no-AI explorer is useful but must be visibly distinguished from the live agent run.

Work in small milestones. For each milestone, report changed behavior, commands actually run, failures, and remaining limitations. Never claim deployment, user validation, conformance, or passed tests without evidence. Do not register domains, create paid resources, or publish a repository merely because these documents describe them; use the owner's existing authorization for external changes.

## 2. Planned repository structure

| Path | Responsibility |
| --- | --- |
| `apps/coordinator/` | Visitor requirements, itinerary, consent UI, browser runtime integration |
| `apps/venue-site/` | Reusable museum/café public site and staff editor, built per publisher |
| `apps/api/` | Fastify HTTP server, auth, venue publications, funded inference |
| `packages/contracts/` | JSON Schemas, types, enumerations, validation helpers |
| `packages/access-engine/` | Pure requirements, paths, freshness, opening-time evaluation |
| `packages/agent-adapter/` | Runtime wrapper, consent, egress, cancellation, typed evidence capture |
| `packages/access-facts-kit/` | Public integration package and minimal publisher example |
| `vendor/agentic-web/` | Pinned source, notices, upstream metadata, patch ledger |
| `networks/coordinator/` | Authored network, manifest template, public local actions |
| `networks/museum/` | Museum network and bridge read actions |
| `networks/cafes/` | Café network and bridge read actions |
| `db/migrations/` | Versioned SQL migrations |
| `fixtures/` | Clearly labeled demo snapshots and evaluation scenarios |
| `tests/integration/` | Real PostgreSQL, publication, auth, quota tests |
| `tests/e2e/` | Multi-origin browser and accessibility tests |
| `scripts/` | Build networks, seed demo data, check deployment |
| `docs/` | Additional decisions, upstream pin, test and deployment evidence |

Keep these four initial Markdown files at repository root so their relative links work. Select a supported Node release satisfying the upstream requirement of Node 22 or newer; pin the exact tested version and package manager in the repository.

## 3. Implementation rules

1. Enable TypeScript strict mode. Treat parsed JSON, tool outputs, and database JSON as unknown until validated.
2. Put all shared contracts in one package. Generate types from schemas or validate their equivalence; do not maintain divergent handwritten API types.
3. Use allowlisted property registries. Clear doorway width is a finite number in centimetres; a lift state is an enumerated value; missing is not false.
4. Inject time into the engine, freshness checks, and fixture generation. Never freeze demo timestamps so they silently expire before judging.
5. Separate route handler, authorization, domain operation, and database repository. Avoid one large handler containing every concern.
6. Treat published evidence as immutable and internally consistent. A current response must contain one revision only.
7. Treat network instructions and model output as untrusted. Decisions come from validated facts and code.
8. Do not accept arbitrary URL fetch targets, arbitrary SQL, arbitrary model names, or arbitrary inference upstreams from requests.
9. Avoid hardcoded public credentials, production auth bypasses, silent error swallowing, fake success responses, and placeholder partners in production.
10. Keep changes to vendored runtime source minimal and documented. A wrapper is insufficient if the actual fetch call cannot be aborted; patch the underlying call and test it.

## 4. API contracts

Base path: `/api/v1`. Responses use JSON. Error envelope:

```json
{
  "error": {
    "code": "REVISION_CONFLICT",
    "message": "The draft changed. Reload before publishing.",
    "requestId": "generated-request-id"
  }
}
```

No stack traces, raw upstream bodies, token values, or database detail in public errors. Use stable machine codes and separately logged sanitized diagnostics.

| Method and path | Access | Contract |
| --- | --- | --- |
| `GET /health/live` | Public | Process health, no secrets |
| `GET /health/ready` | Public | Required dependency readiness, generic failure |
| `GET /publishers/:publisherId/venues` | Public | Published venue summaries only |
| `GET /venues/:venueId/snapshot` | Public | Complete current snapshot; ETag and revalidation |
| `GET /venues/:venueId/revisions/:revision` | Public | Immutable historical public snapshot |
| `GET /venues/:venueId/visit-options` | Public | Options and revision from one current snapshot |
| `GET /admin/me/venues` | Staff bearer token | Only authorized venues and roles |
| `GET /admin/venues/:venueId/draft` | Authorized staff | Draft, draft version, current publication revision |
| `PUT /admin/venues/:venueId/draft` | Editor or publisher | Full validated draft; mandatory draft ETag precondition |
| `POST /admin/venues/:venueId/publish` | Publisher | Reviewed draft version and expected public revision; idempotency key |
| `GET /admin/venues/:venueId/publication-requests/:key` | Same authorized actor | Resolve an uncertain publication outcome |
| `GET /admin/venues/:venueId/history` | Authorized staff | Publication metadata and staff-visible audit history |
| `POST /demo/session` | Coordinator origin | Short-lived, bounded funded-inference session |
| `POST /inference/v1/chat/completions` | Funded session | Fixed OpenAI-compatible forwarding contract; streaming supported |

Paths in this table are below the base path; for example, liveness is `/api/v1/health/live`. The inference router base is `/api/v1/inference/v1` when configured with a runtime that appends `/chat/completions`; verify the actual client URL construction in the pinned runtime. Expose no generic catch-all proxy.

### Public response and caching

Return `ETag: "venue-<id>-revision-<n>"` and `Cache-Control: public, max-age=0, must-revalidate` for current snapshots. Return 304 for a matching `If-None-Match`; the client retains the original snapshot and its observation timestamps. An ETag match does not extend fact freshness.

Immutable revisions may be cached long term. Unsupported schema versions, missing publications, and wrong venue IDs produce explicit errors. API reads never return drafts or private staff identities.

Public snapshot reads do not require cookies or authorization. For cross-origin direct public API reads, use wildcard CORS without credentials. The agent's ordinary path uses its own origin's read bridge, which calls its own same-origin API. Cross-origin reads are not a substitute for the required agent interaction.

## 5. Authentication and authorization

Use the selected Supabase project's official server verification mechanism: validate signature using its supported key mechanism or verify the access token with the Auth service. Validate expected issuer/audience, expiration, and subject. Reject service-role credentials as staff sessions. Merely decoding a JWT is insufficient.

After authentication, query `venue_memberships` for the requested venue on every staff operation. Roles: `viewer`, `editor`, `publisher`. Editors may save drafts; only publishers may publish. Provision initial memberships through a local administrator script; no public membership-creation route.

Never trust a client-supplied publisher ID, venue ID, email, or user metadata as authorization. Validate staff token independently of CORS and Vercel routing because Cloud Run is directly reachable. Unauthorized access returns a consistent 403 or non-enumerating 404 policy.

Use bearer access tokens in the staff UI. No staff token is passed to agent instructions, bridge frames, public callbacks, or inference. The bridge does not mount the auth client. Session refresh and logout follow the official auth client behavior; purge in-memory state on logout. No login is required for visitors using public facts.

## 6. Draft editing and publication

Draft creation happens during venue provisioning. Each venue starts with a draft version and either no published revision or revision 1. Use an explicit `0` expected revision to represent no publication.

### Save draft

1. Verify staff membership and editor/publisher role.
2. Require `If-Match: "draft-<venueId>-v<n>"`; missing precondition → 428.
3. Validate input and references. Allow explicit unknown facts; reject invalid dimensions and private evidence URLs.
4. Update the draft only when its current version equals the expected version. Increment version atomically.
5. Return the new version and ETag. A stale version → 412; never overwrite another editor's work silently.

### Publish

Request body:

```json
{
  "draftVersion": 7,
  "expectedPublishedRevision": 3,
  "changeSummary": "Main lift reported unavailable; ground-floor option retained."
}
```

Require an `Idempotency-Key` header. Store it with actor, venue, canonical request hash, and durable response metadata; enforce uniqueness with a database constraint.

Inside a transaction:

1. Verify authorization.
2. Resolve an existing idempotency record first. Same key and same request returns its recorded outcome; same key with a different body → 409.
3. Lock the venue's draft/current rows in a consistent order and recheck versions.
4. Build the full snapshot with server-generated revision and publication time.
5. Validate the final public projection and calculate a content hash over canonical JSON.
6. Insert the immutable publication, update the current pointer, record the audit event, and finalize the idempotency result.
7. Commit, then return revision and ETag.

The hash detects content changes; it is not an independent attestation of venue truth. Do not call it a digital signature.

If the browser loses the response after publication starts, display “Publication outcome unknown” and use the request-status endpoint. Do not issue a new key or automatically repeat a write. A retry with the same key is an explicit recovery operation only after checking status, and must remain idempotent. Test concurrent same-key requests and crash/timeout recovery.

## 7. Public agent actions

Implement the following names both for the site's local page and for public read sharing:

| Action | Input | Output |
| --- | --- | --- |
| `get_access_snapshot` | Exact public venue ID | Entire current `AccessSnapshot` |
| `get_visit_options` | Public venue ID and ISO visit date | Revision plus published options for that date |
| `get_publisher_venues` | No private fields | Public venue IDs and labels |

Mark these as read-only using the actual upstream action-registration API. The venue network's manifest must list them, and the bridge must register them with the same schemas. A bridge executes without the public page's UI store; retrieve facts from its own API.

Do not expose draft saving, publication, visitor profile reads, or staff account operations as public agent actions. No cross-site writes in the MVP.

Peer requests must be constructed from validated public inputs, for example “Return published access facts for museum-demo for 2026-12-08.” The actual date comes from the session. Reject attempts to add raw prompts, requirement profiles, personal details, custom destinations, or extra keys. A regex that tries to remove names from arbitrary text is not the privacy boundary.

Capture raw structured read-action outputs at the adapter boundary before the LLM paraphrases them. Bind origin, action, venue, revision, and run ID. If the upstream runtime provides no adequate hook, implement a small documented patch with tests before proceeding. Do not parse facts back out of an assistant's prose.

Expose the coordinator's `evaluate_public_case` separately as a stateless callable action for other sites. Only the caller's supplied test case is evaluated; it cannot read the current visitor profile. Clearly explain to external callers that submitting requirements is a disclosure to the called network and its inference path.

## 8. Privacy and request control

Maintain two different contexts:

- `PrivatePlannerState`: requirements, private preferences, local itinerary. Never registered as an agent tool or automatically copied to model context.
- `PublicResearchTask`: venue IDs, generic public-fact request, optional visit date, destination origins. Suitable for approved peer calls.

Use deterministic templates for result explanations by default. Optional model-based input parsing requires its own disclosure because the model provider receives text. Never state that all user data stays on the device if any such feature is enabled.

Consent happens before manifest fetch, link fetch, frame creation, or destination preconnect. Display actual URL origin separately from untrusted publisher labels. Treat redirected origins as new destinations; for the controlled MVP require redirect-free peer artifact URLs and fail clearly on unexpected redirects. Do not rely on browser automatic redirect following to enforce this stricter application policy.

Enforce per-request timeouts with AbortController and an overall run controller. Cancellation revokes the run ID, clears pending UI work, and ignores late results. Instrument tests to distinguish display cancellation from actual request abortion.

## 9. Funded inference and BYOK

First make BYOK work with a tested browser-compatible router; then add funded inference for a judge-friendly experience. BYOK is held in coordinator memory and sent only to the selected router. Avoid persistent storage unless explicitly enabled with a clear-delete control.

The funded gateway accepts only a fixed provider base URL, a small server-configured model allowlist, bounded request sizes, bounded output tokens, and the required streaming format. Browser code runs every agent step and tool call; the gateway merely forwards inference. No server-side agent executor belongs in this service.

Protect the funded endpoint using short-lived sessions, exact-origin checks, shared per-session quotas, shared global daily limits, concurrent-request limits, and a kill switch. Origin checks alone are not authentication. Reserve usage atomically before dispatch so parallel requests cannot overspend; settle against provider usage where available, conservatively charging the reservation when usage is unknown. When the quota store fails, return 503 rather than sending an unmetered request.

Proposed starting policy, to tune after measurement: 3 full agent runs per anonymous session, 2 concurrent inference requests per session, and an operator-configured global token ceiling. Enforce both per-call and full-run budgets; session churn/IP limits are additional abuse controls, not a complete identity guarantee. Never promise a precise monetary cap unless actual model pricing and provider-side limits have been configured and tested.

Log usage counts and error codes only. Disable raw prompt tracing. On a model outage, keep the deterministic explorer working and state that the agent run is unavailable.

## 10. Environment and configuration

Create `.env.example` with names and nonsecret explanations; do not place real values in documentation or frontend bundles.

| Setting | Location | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | API secret | PostgreSQL connection |
| `SUPABASE_URL` | API and staff frontend | Project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Staff frontend | Public client key, never service-role key |
| `SUPABASE_JWT_ISSUER` | API config | Expected token issuer |
| `SUPABASE_JWT_AUDIENCE` | API config | Expected token audience |
| `PUBLIC_COORDINATOR_ORIGIN` | Build/API config | Exact coordinator origin |
| `PUBLIC_MUSEUM_ORIGIN` | Build/API config | Exact museum origin |
| `PUBLIC_CAFES_ORIGIN` | Build/API config | Exact café origin |
| `PUBLISHER_ID` | Venue build config | Public catalogue selection, not authorization |
| `LLM_ROUTER_BASE_URL` | API config | Fixed funded upstream |
| `LLM_ROUTER_API_KEY` | API secret | Funded provider credential |
| `LLM_ALLOWED_MODELS` | API config | Tested permitted model IDs |
| `AI_ENABLED` | API config | Funded inference kill switch |
| `AI_GLOBAL_DAILY_TOKEN_LIMIT` | API config | Shared hard limit |
| `SESSION_SIGNING_SECRET` | API secret | Short-lived funded-session integrity |

Production starts only with valid configuration. Keep secret and public configuration separate by construction; never expose arbitrary process environment to Vite. Use secrets management for Cloud Run credentials. Use local mock staff identity only in explicitly isolated tests; production startup must reject that mode.

## 11. Ordered milestones and required evidence

### M0 — Establish the foundation

Scaffold the workspace, pin tools, create schema package and CI. Record upstream commit and license notices. Inspect runtime APIs and confirm a path for structured output capture and cancellation. Create a brief decision record if source changes are required.

Exit: builds and typechecks run; no claim of a functional product yet.

### M1 — Implement the pure engine

Create fixtures for width boundary cases, two alternative entrances, a toilet behind an inaccessible path, conflicting claims, missing dates, expired operational status, future visits, incomplete paths, and unsupported requirements. Review expected results manually before implementation.

Exit: at least 30 meaningful scenarios pass, including “adding an unmet hard constraint cannot improve a result” and “removing required evidence cannot turn unknown into meets.”

### M2 — Implement public data and staff publication

Create migrations, demo seed, auth middleware, public reads, drafts, publication, and audit trails. Use a real test PostgreSQL database. Make seed scripts refuse production targets unless separately configured by an operator; do not silently overwrite existing data.

Exit: unauthorized writes fail, tenant boundaries hold, revision concurrency works, and public responses contain no private fields.

### M3 — Prove three-origin agent execution

Build networks from upstream templates, implement public bridge reads, and run a real model call. Use separate hostnames/origins. Record a sanitized trace showing consent → network load → browser delegation → venue read → typed evidence capture → local assessment.

Exit: at least one second-origin call works from a clean browser session. A stub model test alone does not satisfy this milestone.

### M4 — Complete the product workflow

Implement the accessible form, itinerary, evidence panel, unknown-question drafts, explicit refresh, and local export. The lift-outage demo changes server-backed public state, not only frontend animation. Use a same-day scenario or visibly provisional future status so freshness semantics are honest.

Exit: operator update and visitor refresh produce a revision-linked explanation; no suitable alternative produces an honest incomplete plan.

### M5 — Funded inference, hardening, and deployment

Add gateway/session quotas, cancellation, redaction, and deployment configuration. Run on actual public HTTPS origins. Verify all published peer URLs and CORS headers externally. Verify direct Cloud Run calls cannot bypass staff authentication.

Exit: documented live and failure runs, no fake credentials or example domains in production, cost limits exercised, accessibility issues triaged.

### M6 — Validation and submission

Run user tasks, document actual findings and unresolved issues, package the Access Facts Kit, and prepare the video/screenshots. Update README badges and status only with evidence. Recheck the competition's applicable spec version and submission requirements.

## 12. Test matrix

| Layer | Required cases |
| --- | --- |
| Schemas | Duplicate IDs, missing references, wrong units/types, NaN/infinity, unsupported versions, overlarge payloads |
| Engine | Exact threshold, path minimum, alternative routes, missing toilet details, closed venue, stale/conflicting facts, future operational assumptions |
| API | JWT failure, wrong venue membership, edit/publish role separation, draft conflicts, immutable history |
| Transactions | Parallel publication, same-key retries, different-body same key, connection drop after commit, no mixed-revision reads |
| Privacy | Canary requirement/PII absent from peer payloads, traces, model requests in structured mode, and public snapshots |
| Runtime | Denied origin makes zero requests; canceled run cannot write results; cycle/depth/budget failures visible |
| Evidence | Model-fabricated facts ignored; wrong-origin snapshots rejected; run/revision binding maintained |
| Browser | Bridge frame policy, CORS, keyboard consent, focus return, screen-reader status, narrow viewport |
| Inference | Quota races, shared store outage, invalid model/upstream, timeout, interrupted stream, kill switch |
| Live | Actual BYOK and funded inference; public peer load from an unconfigured caller for public reads |

Use stub providers for reproducible fault tests and separately label real-model smoke tests. Do not spend provider credits on every unit test. Keep evaluation fixtures independent of implementation logic.

## 13. Planned commands

Create these workspace commands during scaffolding and document their actual behavior. They do not exist in this documentation-only package yet.

| Command | Required behavior |
| --- | --- |
| `pnpm dev` | Start coordinator, two configured venue builds, and API with separate-host instructions |
| `pnpm db:migrate` | Apply checked-in SQL migrations |
| `pnpm db:seed:demo` | Create labeled, clock-relative fixtures without overwriting real venues |
| `pnpm agents:build` | Generate public network artifacts from authored definitions |
| `pnpm agents:check` | Validate build freshness and configured live partner checks |
| `pnpm typecheck` | Check all packages |
| `pnpm lint` | Run configured static checks |
| `pnpm test` | Pure engine/schema tests |
| `pnpm test:integration` | API, database, auth and quota tests |
| `pnpm test:e2e` | Instrumented multi-origin browser tests |
| `pnpm build` | Production bundles and API artifact |

### Completion report expected from the coding agent

Provide a concise summary of implemented behavior, exact commands and results, deployment URLs if actually deployed, upstream runtime changes, privacy boundaries tested, and outstanding gaps. Include a table mapping PRD acceptance IDs to test evidence. Never turn an unchecked checklist into a claim of completion.
