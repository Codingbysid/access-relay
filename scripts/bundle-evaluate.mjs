import * as esbuild from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outfile = process.argv[2] || path.join(root, 'sites/coordinator/evaluate-browser.js');

await esbuild.build({
  entryPoints: [path.join(root, 'packages/access-engine/src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['es2022'],
  outfile,
  sourcemap: false,
});

console.log(`bundled evaluate -> ${outfile}`);
