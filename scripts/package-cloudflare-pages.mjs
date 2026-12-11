import { access, copyFile } from 'node:fs/promises';

await access('dist/index.html');
const containsBackend = await access('dist/server.mjs').then(() => true, () => false);
if (containsBackend) throw new Error('Build the frontend with vite build before packaging Pages.');
await copyFile('deploy/cloudflare/worker.mjs', 'dist/_worker.js');
