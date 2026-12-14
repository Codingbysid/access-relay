import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const expectedCommit = 'e56bedda9e6bd6df64532303e0faa45bf86a460e';
const pin = JSON.parse(await readFile(join(root, 'vendor/UPSTREAM_PIN.json'), 'utf8'));

if (pin.commit !== expectedCommit) {
  console.error(`Upstream commit mismatch: ${pin.commit}`);
  process.exit(1);
}

for (const file of pin.files) {
  const body = await readFile(join(root, file.path));
  const digest = createHash('sha256').update(body).digest('hex');
  if (digest !== file.sha256) {
    console.error(`Checksum mismatch for ${file.path}`);
    console.error(`  expected ${file.sha256}`);
    console.error(`  actual   ${digest}`);
    process.exit(1);
  }
}

console.log(`Vendored ${pin.repository} @ ${pin.commit} (${pin.files.length} checksums matched).`);
console.log(`Patch ledger entries: ${pin.patches.length}`);
for (const patch of pin.patches) {
  console.log(`  - ${patch}`);
}

const requiredSites = [
  'sites/museum/agent-manifest.json',
  'sites/museum/museum_access.network.json',
  'sites/museum/bridge/action-bridge.html',
  'sites/museum/bridge/bridge-actions.js',
  'sites/museum/staff/index.html',
  'sites/cafes/agent-manifest.json',
  'sites/cafes/cafe_access.network.json',
  'sites/coordinator/agent-manifest.json',
  'sites/coordinator/accessrelay_planner.network.json',
  'sites/coordinator/evaluate-browser.js',
  'sites/coordinator/runtime/llm.js',
  'sites/origins.json',
];

const coordinatorLlm = await readFile(join(root, 'sites/coordinator/runtime/llm.js'), 'utf8');
const coordinatorEngine = await readFile(join(root, 'sites/coordinator/runtime/engine.js'), 'utf8');
if (!coordinatorLlm.includes('AccessRelay patch 0003') || !coordinatorLlm.includes('isFundedInferenceBase')) {
  console.error('Patch 0003 (funded session bearer) missing from sites/coordinator/runtime/llm.js');
  console.error('Run `pnpm agents:build` first.');
  process.exit(1);
}
if (!coordinatorEngine.includes('async ensureFundedSessionToken(')) {
  console.error('Patch 0003 ensureFundedSessionToken missing from sites/coordinator/runtime/engine.js');
  process.exit(1);
}

const coordinatorRunner = await readFile(join(root, 'sites/coordinator/runtime/runner.js'), 'utf8');
if (
  !coordinatorEngine.includes('AccessRelay patch 0004') ||
  !coordinatorRunner.includes('export function consumeModelBudget(') ||
  !coordinatorLlm.includes('runIdHeader()') ||
  !coordinatorLlm.includes('llmOptions') ||
  !coordinatorRunner.includes('llmOptions: ctx.composition?.llmOptions')
) {
  console.error('Patch 0004 (bounded, abortable graph turns) missing from sites/coordinator/runtime.');
  console.error('Run `pnpm agents:build` first.');
  process.exit(1);
}

let missing = 0;
for (const rel of requiredSites) {
  try {
    await access(join(root, rel));
  } catch {
    console.error(`Missing built artifact: ${rel}`);
    missing += 1;
  }
}
if (missing) {
  console.error('Run `pnpm agents:build` before agents:check can validate live partner artifacts.');
  process.exit(1);
}

console.log('Built site artifacts are present.');

const originsMeta = JSON.parse(await readFile(join(root, 'sites/origins.json'), 'utf8'));
const isHttpsProd =
  typeof originsMeta.coordinator === 'string' && originsMeta.coordinator.startsWith('https://');
if (isHttpsProd) {
  const prodFiles = [
    'sites/museum/agent-manifest.json',
    'sites/museum/museum_access.network.json',
    'sites/cafes/agent-manifest.json',
    'sites/cafes/cafe_access.network.json',
    'sites/coordinator/agent-manifest.json',
    'sites/coordinator/accessrelay_planner.network.json',
  ];
  const forbidden = /(127\.0\.0\.1|localhost|localtest\.me|\.example\b)/i;
  for (const rel of prodFiles) {
    const content = await readFile(join(root, rel), 'utf8');
    const match = forbidden.exec(content);
    if (match) {
      console.error(`Production HTTPS build check failed: ${rel} contains "${match[0]}".`);
      process.exit(1);
    }
  }
  console.log('HTTPS production manifests and network files are free of local/example hosts.');
} else {
  console.log('Live partner checks against public HTTPS origins are not run in this local milestone.');
}
