# M0 decision: pinned runtime, no source patch yet

Inspected on 8 December 2026. The tree in `vendor/agentic-web/` is `cognizant-ai-labs/agentic-web` at commit `e56bedda9e6bd6df64532303e0faa45bf86a460e` (MVP Profile 0.3). The repository license and `skills/agentify-website/runtime/LICENSE.txt` are Apache-2.0. `vendor/UPSTREAM_PIN.json` records the archive SHA-256 and checksums of the files this milestone relies on. No vendored file was modified.

## What the runtime actually exports

`skills/agentify-website/runtime/index.js` exports `boot`, `Engine`, `ActionRegistry`, `AgentNetwork`, `validateNetwork`, `mountApp`, and `TraceBus`. `boot` loads the hosting page's published network and returns `{ engine, trace, actions }`. `actions.register(definition)` is the page-facing registration facade. There is no separate server-side agent executor in this runtime.

## Structured action results

`ActionRegistry.register` accepts `effect: "read" | "write" | "irreversible"`, `availability: "local-only" | "bridge" | "top-level"`, `inputSchema`, optional `outputSchema`, and an `execute(args, { requestId, signal })` function. `ActionRegistry.execute` clones the return value, validates `outputSchema` when present, and returns receipts `{ action, requestId, status, result }`.

That receipt is the structured capture point. The model-facing trace is not: `runner.js` stores `result.content.slice(0, 200)` on `tool_result`, and `ui.js` shortens previews again. Milestone M3 must wrap `execute` (or the registry call) and store the receipt with run id, origin, venue id, and revision before any assistant text is accepted as evidence. Facts will not be parsed back out of prose.

Action schemas are a closed keyword subset (`actions.js`, `checkSchema`). `const`, `oneOf`, and `format: "date-time"` are rejected. Public AccessRelay JSON Schemas stay on Ajv. The M3 action registration schemas have to be written in the runtime subset, with the same allowlisted fields (venue id and visit date only).

`cloneData` rejects action payloads above 64 KB. Architecture caps published snapshots at 256 KiB for the HTTP API. The bridge is tighter. M3 demo snapshots that travel through an action must stay at or under 64 KB, or `cloneData` has to be patched and the patch tested. This milestone does not change that limit.

## Cancellation

| Call | Abort behaviour in the pinned source |
| --- | --- |
| Model chat (`llm.js`) | Honors an `AbortSignal`. `runInterruptibleModelCall` aborts an in-flight model request when the visitor steers. |
| Website action (`actions.js`) | Passes a signal that is aborted only when that action's own `timeoutMs` timer fires (100–300000 ms, default 180000). |
| Peer manifest and network fetch (`remote.js`, `fetchManifest`, `fetchText`) | `fetch(url)` with no signal and no timeout. `linking.md` documents that a peer which accepts the connection and never answers waits until reload. |
| Run budget (`linking.md`, `runner.js`) | The 90-second limit is checked when an agent or partner call starts. It does not stop a call that has already started. Tool calls are not aborted by steering. |

A UI timer therefore does not cancel a peer fetch or a billable model call. Before M3 claims cancellation, patch `fetchManifest` / `fetchText` so they take an `AbortSignal` and a hard timeout, and make the adapter drop late receipts after the run id is revoked even if an upstream tool cannot be interrupted. Those patches are not applied now.

## Consent preview

`ui.js` renders `info.requestText.slice(0, 140)` on the runtime consent card. The partner still receives the whole request (`linking.md`). AccessRelay consent has to show the full allowlisted payload and the exact origin before any manifest fetch, frame load, or preconnect. The truncated runtime card is not that display. The adapter owns the full-payload gate; a runtime patch is only needed if the built-in card would contact a peer before our gate runs.

## Loopback credentials

`linking.md` documents that the runtime key cookie is shared across ports on one host name. Cross-origin tests have to use distinct host names, not distinct ports on `localhost`.

## Decision

Do not patch the vendored runtime in M0 or M1. The compatibility engine does not import it. The M3 adapter must use the receipt path above and land the fetch-abort patch before any live peer demo is described as cancellable.
