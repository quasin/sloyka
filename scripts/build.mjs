import { build, context } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const watch = process.argv.includes('--watch');

const common = {
  bundle: true,
  sourcemap: true,
  logLevel: 'info',
  target: 'node22',
};

const configs = [
  {
    ...common,
    entryPoints: [join(root, 'src/main/index.ts')],
    outfile: join(dist, 'main/index.js'),
    platform: 'node',
    format: 'cjs',
    external: ['electron', 'electron-updater'],
  },
  {
    ...common,
    entryPoints: [join(root, 'src/preload/index.ts')],
    outfile: join(dist, 'preload/index.js'),
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
  },
  {
    ...common,
    entryPoints: [join(root, 'src/renderer/app.ts')],
    outfile: join(dist, 'renderer/app.js'),
    platform: 'browser',
    format: 'iife',
    target: 'chrome130',
  },
];

async function copyStatic() {
  const staticDir = join(dist, 'renderer');
  await mkdir(staticDir, { recursive: true });
  for (const file of ['index.html', 'styles.css']) {
    await cp(join(root, 'src/renderer', file), join(staticDir, file));
  }
}

if (watch) {
  await rm(dist, { recursive: true, force: true });
  await copyStatic();
  for (const cfg of configs) {
    const ctx = await context(cfg);
    await ctx.watch();
  }
  console.log('Watching for changes... (start electron manually: npx electron .)');
} else {
  await rm(dist, { recursive: true, force: true });
  await mkdir(dist, { recursive: true });
  await Promise.all(configs.map((cfg) => build(cfg)));
  await copyStatic();
  console.log('Build complete:', dist);
}

if (!existsSync(join(root, 'node_modules/electron/dist/electron'))) {
  console.warn('Electron binary not found. Run: node node_modules/electron/install.js');
}
