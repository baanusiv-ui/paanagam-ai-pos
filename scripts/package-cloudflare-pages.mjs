import { access } from 'node:fs/promises';
import { build } from 'esbuild';

await access('dist/index.html');
const containsBackend = await access('dist/server.mjs').then(() => true, () => false);
if (containsBackend) throw new Error('Build the frontend with vite build before packaging Pages.');
// Pages expects a deployable single-file worker; bundle the gateway dependency.
await build({ entryPoints: ['deploy/cloudflare/worker.mjs'], outfile: 'dist/_worker.js', bundle: true, format: 'esm', platform: 'browser', target: 'es2022' });
