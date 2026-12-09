import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const serveSite = path.join(root, 'vendor/agentic-web/skills/agentify-website/scripts/serve_site.mjs');

// Distinct hostnames: plan.localtest.me / localhost / 127.0.0.1
// Coordinator static agent shell (publisher_funded) on :8080 for zero-BYOK demos.
// React planner: pnpm --filter @accessrelay/coordinator dev (use another port if needed).
const sites = [
  { id: 'coordinator', host: '127.0.0.1', port: 8080, openAs: 'plan.localtest.me' },
  { id: 'museum', host: '127.0.0.1', port: 8081, openAs: 'localhost' },
  { id: 'cafes', host: '127.0.0.1', port: 8082, openAs: '127.0.0.1' },
];

const children = [];

function start(site) {
  const folder = path.join(root, 'sites', site.id);
  const child = spawn(
    process.execPath,
    [serveSite, folder, '--host', site.host, '--port', String(site.port), '--open-as', site.openAs],
    { stdio: 'inherit' },
  );
  children.push(child);
  child.on('exit', (code) => {
    console.error(`${site.id} exited with ${code}`);
    stopAll();
    process.exit(code || 1);
  });
}

function stopAll() {
  for (const child of children) child.kill('SIGTERM');
}

process.on('SIGINT', () => {
  stopAll();
  process.exit(0);
});
process.on('SIGTERM', () => {
  stopAll();
  process.exit(0);
});

for (const site of sites) start(site);

console.log('Serving AccessRelay demo origins:');
console.log('  coordinator  http://plan.localtest.me:8080  (publisher_funded agent shell)');
console.log('  museum       http://localhost:8081');
console.log('  cafes        http://127.0.0.1:8082');
console.log('  staff editor http://localhost:8081/staff/');
console.log('API should already be running at http://127.0.0.1:8787');
