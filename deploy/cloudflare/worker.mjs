const POS_HOST = 'pos.96degree.co.in';
const POS_ORIGIN = 'https://paanagampos-1000670241728.asia-southeast1.run.app';
const NO_STORE = 'private, no-store, max-age=0';

const hopByHop = [
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailer', 'transfer-encoding', 'upgrade',
];

function removeHopByHop(headers) {
  const nominated = headers.get('connection')?.split(',') ?? [];
  for (const name of [...hopByHop, ...nominated.map(name => name.trim()).filter(Boolean)]) {
    headers.delete(name);
  }
}

function unavailable(status, error) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': NO_STORE } });
}

export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    const isProduction = incoming.origin === `https://${POS_HOST}` && env.POS_PROXY_ENABLED === '1';

    if (incoming.pathname === '/api' || incoming.pathname.startsWith('/api/')) {
      if (!isProduction) return unavailable(503, 'POS API is disabled on this preview.');

      const upstream = new URL(POS_ORIGIN);
      upstream.pathname = incoming.pathname;
      upstream.search = incoming.search;
      const headers = new Headers(request.headers);
      removeHopByHop(headers);
      for (const name of [...headers.keys()]) {
        if (name === 'host' || name === 'forwarded' || name.startsWith('x-forwarded-')) {
          headers.delete(name);
        }
      }
      headers.set('X-Forwarded-Host', POS_HOST);
      headers.set('X-Forwarded-Proto', 'https');

      try {
        const response = await fetch(upstream, {
          method: request.method,
          headers,
          body: request.body,
          redirect: 'manual',
          cache: 'no-store',
        });
        const result = new Response(response.body, response);
        removeHopByHop(result.headers);
        result.headers.set('Cache-Control', NO_STORE);
        result.headers.set('CDN-Cache-Control', 'no-store');
        result.headers.set('Cloudflare-CDN-Cache-Control', 'no-store');
        return result;
      } catch {
        return unavailable(502, 'POS backend is unavailable.');
      }
    }

    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.headers.set('X-Frame-Options', 'DENY');
    const isolation = isProduction ? '' : "; connect-src 'self'; form-action 'self'; frame-src 'none'";
    response.headers.set('Content-Security-Policy', `base-uri 'self'; frame-ancestors 'none'; object-src 'none'${isolation}`);
    if (incoming.pathname === '/sw.js' || response.headers.get('Content-Type')?.includes('text/html')) {
      response.headers.set('Cache-Control', 'no-cache');
    }
    return response;
  },
};
