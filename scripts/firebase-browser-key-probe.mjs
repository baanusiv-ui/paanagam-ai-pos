import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const authOrigin = 'https://identitytoolkit.googleapis.com';
const productionProject = 'cryptic-form-279508';

function exactHttpsOrigin(value) {
  const parsed = new URL(value);
  if (parsed.protocol !== 'https:' || parsed.origin !== value) throw Error('Expected an exact HTTPS origin.');
  return parsed.origin;
}

async function probe(browser, origin, apiKey) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const harness = origin + '/__pos-firebase-restriction-probe__';
  try {
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.isNavigationRequest() && request.url() === harness) {
        return route.fulfill({
          contentType: 'text/html',
          headers: { 'referrer-policy': 'strict-origin-when-cross-origin' },
          body: '<!doctype html><title>Firebase restriction probe</title>',
        });
      }
      if (url.origin === authOrigin && url.pathname === '/v1/projects' && request.method() === 'GET') {
        return route.continue();
      }
      return route.abort();
    });
    const page = await context.newPage();
    await page.goto(harness);
    const result = await page.evaluate(async ({ authOrigin, apiKey }) => {
      const url = new URL('/v1/projects', authOrigin);
      url.searchParams.set('key', apiKey);
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10000) });
      const payload = await response.json();
      const details = Array.isArray(payload.error?.details) ? payload.error.details : [];
      return {
        status: response.status,
        projectId: payload.projectId,
        authorizedOrigin: Array.isArray(payload.authorizedDomains) &&
          payload.authorizedDomains.includes(location.hostname),
        referrerBlocked: details.some(entry => entry?.reason === 'API_KEY_HTTP_REFERRER_BLOCKED'),
        serviceDenied: payload.error?.status === 'PERMISSION_DENIED' &&
          payload.error?.message === 'Permission denied on the service.',
      };
    }, { authOrigin, apiKey });
    return result;
  } finally {
    await context.close();
  }
}

let browser;
let phase = 'configuration';
try {
  const [configPath, ...extra] = process.argv.slice(2);
  if (!configPath || extra.length) throw Error('Expected one private staging config.');
  const { projectId, projectNumber, apiKey, allowedOrigin, deniedOrigin } = JSON.parse(await readFile(configPath, 'utf8'));
  const allowed = exactHttpsOrigin(allowedOrigin);
  const denied = exactHttpsOrigin(deniedOrigin);
  if (!/^[a-z][a-z0-9-]{4,29}$/.test(projectId) || projectId === productionProject ||
      (projectNumber !== undefined && (typeof projectNumber !== 'string' ||
        !/^\d{6,15}$/.test(projectNumber) || projectNumber === '1000670241728')) ||
      typeof apiKey !== 'string' || !/^AIza[A-Za-z0-9_-]{35}$/.test(apiKey) || allowed === denied) {
    throw Error('Invalid staging configuration.');
  }

  phase = 'browser startup';
  const { chromium } = createRequire(import.meta.url)(process.env.POS_BROWSER_TOOL_PATH);
  browser = await chromium.launch({ headless: true });
  phase = 'allowed origin and project';
  const accepted = await probe(browser, allowed, apiKey);
  if (accepted.status !== 200 || (accepted.projectId !== projectId &&
      !(projectNumber && accepted.projectId === projectNumber)) || !accepted.authorizedOrigin) {
    throw Error('Allowed origin or staging project did not match.');
  }
  phase = 'denied origin';
  const rejected = await probe(browser, denied, apiKey);
  if (rejected.status !== 403 || !(rejected.referrerBlocked || rejected.serviceDenied)) {
    throw Error('Google service rejection required.');
  }
  console.log(JSON.stringify({
    allowed: 200,
    denied: 403,
    reason: rejected.referrerBlocked ? 'API_KEY_HTTP_REFERRER_BLOCKED' : 'PERMISSION_DENIED',
  }));
} catch {
  console.error('Staging restriction probe failed at ' + phase + '.');
  process.exitCode = 1;
} finally {
  await browser?.close();
}
