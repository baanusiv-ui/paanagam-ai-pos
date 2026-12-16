const POS_HOST = 'pos.96degree.co.in';
import originGateway from './origin-gateway.mjs';
const NO_STORE = 'private, no-store, max-age=0';

function unavailable(status, error) {
  return Response.json({ error }, { status, headers: { 'Cache-Control': NO_STORE } });
}

export default {
  async fetch(request, env) {
    const incoming = new URL(request.url);
    const isProduction = incoming.hostname === POS_HOST;
    if (isProduction) {
      if (env.POS_PROXY_ENABLED !== '1') return unavailable(503, 'POS gateway is disabled.');
      // All POS navigation, assets, API calls and webhooks use the same Supabase origin.
      return originGateway.fetch(request);
    }
    if (incoming.pathname === '/api' || incoming.pathname.startsWith('/api/')) {
      return unavailable(503, 'POS API is disabled on this preview.');
    }

    const asset = await env.ASSETS.fetch(request);
    const response = new Response(asset.body, asset);
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    response.headers.set('X-Frame-Options', 'DENY');
    const isolation = "; connect-src 'self'; form-action 'self'; frame-src 'none'";
    response.headers.set('Content-Security-Policy', `base-uri 'self'; frame-ancestors 'none'; object-src 'none'${isolation}`);
    if (incoming.pathname === '/sw.js' || response.headers.get('Content-Type')?.includes('text/html')) {
      response.headers.set('Cache-Control', 'no-cache');
    }
    return response;
  },
};
