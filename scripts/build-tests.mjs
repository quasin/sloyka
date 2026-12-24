import { build } from 'esbuild';
import { readdir, rm, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const testsDir = join(root, 'tests');
const outDir = join(root, 'dist-tests');

await rm(outDir, { recursive: true, force: true });
await mkdir(outDir, { recursive: true });

const entries = (await readdir(testsDir)).filter((f) => f.endsWith('.test.ts')).map((f) => join(testsDir, f));
if (entries.length === 0) {
  console.error('No test files found');
  process.exit(1);
}

await build({
  entryPoints: entries,
  outdir: outDir,
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  sourcemap: 'inline',
  logLevel: 'warning',
});

console.log(`Built ${entries.length} test file(s) -> ${outDir}`);
