// Bundles the Electron main process (electron/main.ts + the local API server) into one CommonJS file.
import { build } from 'esbuild';

const shared = {
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  external: ['electron'],
  sourcemap: false,
  logLevel: 'info',
};

await build({ ...shared, entryPoints: ['electron/main.ts'], outfile: 'electron-dist/main.cjs' });
// Preload runs in the sandboxed page; it may only require('electron')
await build({ ...shared, entryPoints: ['electron/preload.ts'], outfile: 'electron-dist/preload.cjs' });
