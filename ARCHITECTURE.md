# AccessRelay — Architecture

Version: 0.1 • 8 December 2026 • Status: proposed architecture, not an implemented system

Read [PRD.md](PRD.md) for product scope and [BACKEND_IMPLEMENTATION.md](BACKEND_IMPLEMENTATION.md) for build instructions. The contracts in this document govern the planned implementation; upstream agent protocol details must follow the pinned reference source rather than invented SDK methods.

## 1. Architecture decisions

| Decision | Choice and reason |
| --- | --- |
| Client | TypeScript, React, Vite; accessible forms and browser-owned orchestration |
| Agent runtime | Vendor the Open Agentic Web reference browser runtime at a recorded commit; integrate through a narrow adapter |
| Server | TypeScript, Fastify, JSON Schema/Ajv validation; a modest API for venue content and optional funded inference |
| Persistence | PostgreSQL, SQL migrations, immutable published snapshots |
| Staff identity | Supabase Auth; server validates tokens and venue membership |
| Visitor state | Browser memory by default; optional explicit device save, clearable by user |
| Hosting | Vercel for static frontends; Google Cloud Run for the API; same-origin `/api` rewrites; managed PostgreSQL |
| Tests | Vitest for pure logic, API/database integration tests, Playwright for actual browser boundaries |
| Inference | Bounded publisher-funded path plus tested BYOK; no server-side agent orchestration |

Pin exact dependency versions and a lockfile during scaffolding. Package names here are design choices, not assertions about their latest releases. Use official documentation when implementing their APIs.

## 2. Topology and ownership

```mermaid
flowchart TD
  U["Visitor browser"] --> C["Coordinator UI and agent runtime"]
  C --> E["Local compatibility engine"]
  C --> R["Selected inference service"]
  C -->|"Approved artifact and bridge access"| M["Museum origin"]
  C -->|"Approved artifact and bridge access"| F["Café origin"]
  M --> A["Venue API"]
  F --> A
  S["Authenticated venue staff"] --> A
  A --> D["PostgreSQL"]
```

The diagram groups request destinations; peer networks execute in the coordinator browser, not in the venue API. Peer read handlers execute on their own origin through the action bridge. Inference occurs at the selected service unless a separately implemented local model is used.

Production origin roles, with example domains that must be replaced before deployment:

| Origin | Role | Public networks |
| --- | --- | --- |
| `https://plan.accessrelay.example` | Visitor coordinator | `accessrelay_planner` |
| `https://museum.accessrelay.example` | Museum publisher | `museum_access` |
| `https://cafes.accessrelay.example` | Café publisher, two demo branches | `cafe_access` |

These origins may share an API deployment and database for the hackathon. That is operational reuse, not proof of independent organizational ownership. A venue can later deploy the same publisher with its own API and storage.

Cross-origin composition must be tested across distinct hostnames, not just ports. The reference runtime documents a loopback key-cookie behavior that can share credentials across ports on one host. Disable that mirroring in the adapter or use the documented separate-host setup and test that credentials never reach peers.

## 3. Open Agentic Web contract

Reference inspected on 8 December 2026:

- Repository: `cognizant-ai-labs/agentic-web`
- Commit: `e56bedda9e6bd6df64532303e0faa45bf86a460e`
- Specification: MVP Profile 0.3 in `docs/worldwide_agentic_web_mvp_spec.md`
- Runtime: `skills/agentify-website/runtime/`
- Build/check scripts: `skills/agentify-website/scripts/`

Before implementation, retrieve source files at this exact commit, record licenses and checksums, and inspect the actual exports. No runtime import signature is specified here. Keep local modifications as reviewable patches with focused tests.

### Published artifacts

| Path | Content |
| --- | --- |
| `/agent-manifest.json` | Network entries with exact `name`, `front_man`, and `hocon`; inference and peer policy metadata |
| `/<name>.network.json` | Fully resolved Neuro SAN-compatible data-only graph |
| `/links.json` | Published peer bindings where used |
| `/runtime/…` | Browser runtime JavaScript served with the application |
| `/site-actions.js` | Local action registration |
| `/bridge/action-bridge.html` | Generated peer bridge page |
| `/bridge/agent-manifest.json` | Generated bridge manifest |
| `/bridge/bridge-actions.js` | Public read actions; no staff tokens or visitor state |

Use upstream templates and build tooling to produce complete manifests. Do not treat this table as a complete manifest schema. A peer URL is the site base plus the exact network name, such as `https://museum.accessrelay.example/museum_access`; it is not simply a URL ending in `.network.json`.

Permit credential-free cross-origin GET on public agent artifacts. Allow framing of the public bridge for intended callers; keep staff pages unframeable. Use a closed outgoing peer policy with exact allowed origins. Public fact reads may be callable by all origins because their output is already public; this does not grant admin access or permission to make outgoing calls.

### Network composition

- Coordinator: `outing_coordinator` front agent delegates public-fact collection to `venue_researcher`; the researcher has only declared venue network links.
- Museum: `museum_access_assistant` delegates to a fact-reader agent with `get_access_snapshot` and `get_visit_options` read actions.
- Café: corresponding two-agent network using the same schema for its two branches.
- Coordinator public peer capability: stateless `evaluate_public_case`, taking caller-supplied synthetic/public requirements and snapshots. It has no access to the current visitor's private profile or itinerary.

All results used by the checker come from schema-validated action outputs captured by the adapter with origin and revision metadata. LLM prose may point to these outputs but cannot create or overwrite evidence. A fabricated model result without a captured snapshot is rejected. An untrusted publisher can still publish false facts; provenance is not independent physical verification.

### Adapter duties

Expose application-owned operations for starting a run, obtaining consent, receiving typed action outputs, canceling work, and reporting sanitized events. Bind every callback to `runId`, action ID, expected origin, venue ID, and schema version.

The reference linking documentation notes that some network fetches lack hard timeouts and that ordinary delegated text is not private-context filtered. It also notes status indicators that can display a failed call as done. AccessRelay must therefore implement or patch:

1. Allowlisted, programmatically constructed peer request payloads; no raw prompt forwarding.
2. Abortable artifact/model requests and overall run cancellation; invalidate stale callbacks even when an upstream operation cannot be interrupted.
3. Actual error, denial, cancellation, and timeout states in the application UI.
4. Full-payload consent display rather than reliance on a truncated preview.
5. Redacted event capture and a barrier preventing peer code from receiving local private actions.

Do not assume a UI timeout has canceled a fetch or stopped billable inference. Track these separately and prevent a canceled run from updating the itinerary.

## 4. Data contracts

### Visitor requirements — private by default

```ts
type CheckStatus = 'meets' | 'conflicts' | 'unknown';
type Requirement =
  | { id: string; kind: 'step_free'; required: boolean }
  | { id: string; kind: 'min_clear_width_cm'; value: number; required: boolean }
  | { id: string; kind: 'toilet_feature'; feature: string; required: boolean }
  | { id: string; kind: 'unassessed'; text: string; required: boolean };
type RequirementProfile = {
  schemaVersion: '1.0';
  requirements: Requirement[];
  visit: { startsAt: string; endsAt: string; timeZone: string };
};
```

Use absolute ISO timestamps for resolved visits and IANA time zones for display and schedule interpretation. Require the user to resolve ambiguous or nonexistent local times. Every example of an 85 cm threshold is a user-selected input, not a regulatory threshold or safety recommendation.

### Public fact and snapshot

```ts
type AccessFact = {
  id: string;
  subjectId: string;
  property: string;
  value: boolean | number | string | null;
  unit?: 'cm';
  state: 'known' | 'unknown';
  basis: 'operator_reported' | 'measured' | 'demo';
  source: { url: string; label: string; publisherRole: string };
  observedAt: string | null;
  validUntil: string | null;
  appliesFrom?: string;
  appliesUntil?: string;
};
type AccessSnapshot = {
  schemaVersion: '1.0';
  venueId: string;
  revision: number;
  publishedAt: string;
  dataMode: 'demo' | 'operator_reported';
  timeZone: string;
  facts: AccessFact[];
  nodes: Array<{ id: string; kind: 'entrance' | 'junction' | 'gallery' | 'dining' | 'toilet' }>;
  segments: Array<{
    id: string;
    from: string;
    to: string;
    factIds: string[];
  }>;
  paths: Array<{
    id: string;
    from: string;
    to: string;
    segmentIds: string[];
    factIds: string[];
  }>;
  visitOptions: Array<{
    id: string;
    label: string;
    requiredPathIds: string[];
    opensAt: string;
    closesAt: string;
  }>;
  pathInventoryComplete: boolean;
};
```

These TypeScript shapes are contract sketches. Implement strict JSON Schemas with enumerated property/feature registries, property-specific value types, finite number checks, supported schema versions, unique IDs, and resolved internal references. Reject extra executable fields. Arbitrary feature strings must not automatically become supported requirements.

Initial supported fact properties: `clear_width_cm` (positive finite number), `step_free` (boolean), `lift_state` (`operational`, `unavailable`, or `unknown`), `toilet_present` (boolean), and `toilet_grab_rails` (boolean). Supported toilet requirement features are `present` and `grab_rails`; step-free access and width use the path requirements. Additional turning-space, transfer-side, or equipment needs remain unassessed until explicitly modeled with users. Node and segment IDs must be unique, endpoints must exist, and ordered segments must form the declared path. A segment fact's `subjectId` must match that segment; facility facts reference the relevant node. Do not borrow facts from a different path or facility.

An explicit `appliesFrom`/`appliesUntil` pair describes the time interval a claim covers, such as a published closure notice. `validUntil` describes when the evidence must be reconfirmed; it is not the reopening date. Reject invalid or reversed intervals. A fresh current operational observation does not imply a future availability guarantee.

Only public evidence URLs are allowed in published snapshots. Do not put staff contact details, private upload links, or user reports containing personal data into the public document. Evidence URLs are displayed as links; the backend does not fetch arbitrary source URLs.

Fact freshness defaults are product policies to validate with operators: 30 days for stable measured dimensions; 15 minutes for lift-operational status. Missing dates or expired evidence produce unknown where relevant. A fresh HTTP response does not renew an observation. Operational status observed now does not establish lift availability on a future visit date; show the planning assumption and require reconfirmation near the visit. A stated outage covering the visit can establish a conflict.

Where multiple current claims disagree and no explicit supersession exists, return unknown with all relevant claim references. Do not silently pick the newest favorable claim.

### Check output

```ts
type Assessment = {
  venueId: string;
  revision: number;
  visitOptionId: string;
  status: CheckStatus;
  checks: Array<{
    requirementId: string;
    status: CheckStatus;
    reasonCode: string;
    factIds: string[];
    pathId?: string;
  }>;
  evaluatedAt: string;
  limitations: string[];
};
```

Freeze reason-code meanings in the schema package: `SUPPORTED`, `WIDTH_BELOW_REQUIREMENT`, `STEP_PRESENT`, `FACILITY_UNAVAILABLE`, `MISSING_FACT`, `STALE_FACT`, `CONFLICTING_FACTS`, `UNSUPPORTED_REQUIREMENT`, `PATH_INCOMPLETE`, `OUTSIDE_OPENING_INTERVAL`, and `FUTURE_STATUS_UNCONFIRMED`.

## 5. Compatibility engine

`evaluate(profile, snapshot, evaluationTime)` is a pure function. Inject time; do not read the clock internally. It makes no network or model calls.

1. Validate schemas, IDs, references, units, timestamps, and evidence eligibility.
2. Enumerate bounded declared visit options and their connected required paths.
3. Evaluate every required constraint against all relevant segments; a route's limiting doorway is the minimum clear opening on that route.
4. Evaluate toilet features and its access path, not just toilet existence.
5. Ensure the whole visit fits within a supported opening interval.
6. Apply the three-state aggregation rules in the PRD.
7. Produce reason codes and fact references; render explanations from templates.

If a constraint is unsupported, preserve it as unknown. Hard requirements are never traded off against preferences. Rank options that meet supported requirements first, then unknown options with explicit warnings; conflicting options are shown only as rejected alternatives. Ties use stable IDs for reproducibility. Do not invent travel time or route accessibility; the MVP uses user-confirmed time gaps and leaves travel unassessed.

## 6. Backend and persistence

The backend owns public venue data, staff access control, draft validation, immutable publication, and funded model forwarding. It does not own the visitor's private comparison logic or run the agent graph.

| Table | Important fields and constraints |
| --- | --- |
| `venues` | UUID, publisher ID, slug, IANA time zone, data mode |
| `publisher_origins` | Exact origin → publisher ID mapping; unique origin |
| `venue_memberships` | Auth subject, venue ID, role; unique membership |
| `venue_drafts` | Venue ID, draft version, JSON document, updated by/at |
| `venue_publications` | Venue ID, revision, validated JSON snapshot, hash, published at/by; unique venue/revision |
| `venue_current` | Venue ID → current revision pointer |
| `publication_requests` | Subject, venue, idempotency key, request hash, response metadata |
| `audit_events` | Actor, venue, operation, revisions, timestamp; no credentials |
| `inference_budgets` | Session/bucket ID, reserved and settled usage, reset time |

Use one database transaction to validate expected versions, insert a publication, move the current pointer, and append the audit event. Historical publications are immutable. Publish only reviewed facts, never a draft on each keystroke.

API contracts and concurrency rules are detailed in the backend guide. Public reads return only a projection of a published snapshot. Never serialize an ORM entity containing private staff fields directly into a response.

## 7. Trust boundaries and privacy

| Boundary | Enforced rule |
| --- | --- |
| User → inference service | Explain optional disclosure; no diagnosis or credentials required in prompts |
| Coordinator → peer | Consent before any contact; fixed public request fields; no profile or full history |
| Peer → coordinator | Schema validation, origin binding, size limits, untrusted text handling |
| Peer → caller tools | No access to private profile/state actions |
| Staff → API | Verified token and venue membership on every operation |
| Browser → funded gateway | Exact origin, short-lived session, fixed model/router, shared quota, bounded body |
| API → database | Least-privilege application role, parameterized queries, transaction boundaries |

Keep API keys out of manifests, logs, traces, source control, URLs, and peer frames. BYOK uses browser memory by default and only an explicitly configured compatible router. Avoid arbitrary endpoint proxying. Staff credentials are used solely on staff-origin API requests; the public bridge must not initialize the staff auth client.

A public read bridge can frame only its own page and invoke its advertised public read actions. Validate message origin, source window, request correlation, and action schema through the upstream bridge implementation and tests. Retain restrictive CSP on other pages. Never apply `frame-ancestors 'none'` to the public bridge if doing so prevents legitimate interoperability.

## 8. Runtime bounds and failure states

Initial application bounds: at most 4 peer invocations, 24 total agent invocations, depth 3, concurrency 2, 10 seconds per artifact fetch, 30 seconds per inference request, and 90 seconds per full user run. Cap public snapshots at 256 KiB and manifest/network artifacts at 512 KiB. Match enforcement to the actual adapter/runtime hooks and document any patch.

States: `idle → awaiting_consent → loading → running → completed`, with exits to `denied`, `failed`, `timed_out`, or `cancelled`. A completed agent response is not automatically a successful evidence check.

Keep prior evidence visible after refresh failure with its original timestamps and a clear failure notice. Never count it as freshly verified. Closing the browser ends orchestration; no background agent operation is promised.

## 9. Deployment and observability

Use separate frontend deployments and exact-origin configuration. Same-origin API rewrites terminate at Cloud Run; the API validates authentication for writes even when called directly. Public reads need no cookies. Use immutable caching for content-hashed runtime assets and revalidation for manifests and current facts.

Log request IDs, status, duration, approved destination origin, public venue ID, revision, and reason codes. Do not log prompts, requirements, tokens, cookies, or complete request bodies by default. Keep detailed trace display in the browser and redact export fields. Metrics must distinguish model response, evidence capture, and completed assessment.

Deployment gates: migrations pass on an empty database; build artifacts validate; public cross-origin tests pass; staff tenant tests pass; private data canaries stay out of peer traffic; no localhost or `.example` links remain in production manifests; a real funded/BYOK run succeeds; failure scenarios stay honest.

## 10. Upstream and research references

- [Pinned specification](https://github.com/cognizant-ai-labs/agentic-web/blob/e56bedda9e6bd6df64532303e0faa45bf86a460e/docs/worldwide_agentic_web_mvp_spec.md)
- [Pinned peer-linking documentation and known limitations](https://github.com/cognizant-ai-labs/agentic-web/blob/e56bedda9e6bd6df64532303e0faa45bf86a460e/skills/agentify-website/references/linking.md)
- [Pinned sample manifest](https://github.com/cognizant-ai-labs/agentic-web/blob/e56bedda9e6bd6df64532303e0faa45bf86a460e/examples/guesthouse_agentified/agent-manifest.json)
- [Reference runtime](https://github.com/cognizant-ai-labs/agentic-web/tree/e56bedda9e6bd6df64532303e0faa45bf86a460e/skills/agentify-website/runtime)
- [WCAG 2.2](https://www.w3.org/TR/WCAG22/)

Architecture precedence: PRD defines product claims; this file defines system boundaries; the backend guide defines implementation tasks. If a discovered upstream constraint prevents a proposed behavior, record the issue and revise the design explicitly instead of silently weakening privacy or compatibility semantics.
