# Access Facts Kit

Reusable AccessRelay building blocks for venues and tooling:

- JSON Schema + semantic validation for `AccessSnapshot` / `RequirementProfile`
- Deterministic `evaluate(profile, snapshot, evaluationTime)` checker (three-state logic)
- A minimal publisher starter (`agent-manifest.json`, network JSON, read-bridge example)

This package does **not** run agents on a server. Peer coordinators fetch published snapshots in the browser after exact-origin consent.

License: Apache-2.0 (see `LICENSE`). Upstream agentic-web notices remain under `vendor/`.

## Install (workspace)

```bash
pnpm add @accessrelay/access-facts-kit
```

## Validate an AccessSnapshot

```ts
import { readFileSync } from 'node:fs';
import { validateAccessSnapshot, accessSnapshotSchema } from '@accessrelay/access-facts-kit';

const raw = JSON.parse(readFileSync('snapshot.json', 'utf8'));
const result = validateAccessSnapshot(raw);
if (!result.ok) {
  console.error(result.issues);
  process.exit(1);
}

// Or validate with your own Ajv instance against accessSnapshotSchema.
console.log('revision', result.value.revision);
```

## Run the deterministic checker standalone

`evaluationTime` must be an injected ISO-8601 string (never `Date.now()` inside the engine).

```ts
import {
  evaluate,
  validateAccessSnapshot,
  validateRequirementProfile,
} from '@accessrelay/access-facts-kit';
import snapshot from './examples/fixtures/minimal-snapshot.json' with { type: 'json' };
import profile from './examples/fixtures/minimal-profile.json' with { type: 'json' };

const snap = validateAccessSnapshot(snapshot);
const req = validateRequirementProfile(profile);
if (!snap.ok || !req.ok) throw new Error('invalid fixtures');

const assessments = evaluate(req.value, snap.value, '2026-12-08T10:00:00.000Z');
console.log(assessments.map((a) => ({ option: a.visitOptionId, status: a.status })));
```

From this package:

```bash
pnpm --filter @accessrelay/access-facts-kit example:evaluate
```

## Publisher starter

See [`examples/publisher-starter/`](./examples/publisher-starter/):

| File | Role |
| --- | --- |
| `agent-manifest.json` | Public network + actions metadata |
| `venue_access.network.json` | Minimal network that only uses website read tools |
| `bridge-actions.example.js` | `get_access_snapshot` / `get_visit_options` without receiving visitor requirements |

Wire the bridge module into a static origin built with the agentic-web `build_network` flow (as AccessRelay does under `networks/` + `pnpm agents:build`). Publish immutable snapshot revisions from your API; the bridge should only return already-published facts.

## Privacy rules (summary)

- Never send `RequirementProfile` or raw visitor prompts to peer venue actions.
- Capture structured action outputs before any LLM paraphrasing.
- Keep evaluation local to the coordinator/browser that holds the private profile.
