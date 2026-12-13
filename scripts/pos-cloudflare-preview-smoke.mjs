import assert from 'node:assert/strict';

// Exact successful isolated preview of the consolidated main Git tree.
// Do not accept a production hostname or an arbitrary URL input.
const origin = 'https://7cecbb93.paanagam-pos-git-preview.pages.dev';
const fetchPreview = path => fetch(new URL(path, origin), {
  redirect: 'manual', signal: AbortSignal.timeout(15000), cache: 'no-store',
});
const shell = await fetchPreview('/');
assert.equal(shell.status, 200, 'preview app shell');
assert.match(shell.headers.get('content-type') ?? '', /text\/html/);
assert.match(shell.headers.get('content-security-policy') ?? '', /connect-src 'self'/);
assert.equal(shell.headers.get('x-frame-options'), 'DENY');
const html = await shell.text();
assert.match(html, /<html/i);
const deep = await fetchPreview('/billing');
assert.equal(deep.status, 200, 'SPA deep link');
assert.match(deep.headers.get('content-type') ?? '', /text\/html/);
const health = await fetchPreview('/api/health');
assert.equal(health.status, 503, 'preview must not reach production API');
assert.match(health.headers.get('cache-control') ?? '', /no-store/);
assert.equal((await health.json()).error, 'POS API is disabled on this preview.');
const sw = await fetchPreview('/sw.js');
assert.equal(sw.status, 200, 'service worker asset');
assert.match(sw.headers.get('content-type') ?? '', /javascript/);
assert.match(sw.headers.get('cache-control') ?? '', /no-cache/);
const manifest = await fetchPreview('/manifest.webmanifest');
assert.equal(manifest.status, 200, 'PWA manifest');
const m = await manifest.json();
assert.ok(m.name && m.start_url, 'PWA manifest fields');
console.log('PASS: isolated preview shell, SPA route, blocked API, service worker and manifest. No production requests or mutations.');
