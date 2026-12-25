// Strict exact-origin CORS allowlist for the separate POS frontend (AI Studio & production).
// Never use wildcard CORS. Does NOT widen ownerOrigins in google-owner-http.mjs:
// owner authentication endpoints independently require same-origin SameSite=Strict checks.
export const APPROVED_POS_CORS_ORIGINS = Object.freeze([
  'https://pos.96degree.co.in',
  'https://paanagam-pos-supabase-candidate.onrender.com',
  'https://ais-dev-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app',
  'https://ais-pre-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app',
]);

const ALLOWED_ORIGIN_SET = new Set(APPROVED_POS_CORS_ORIGINS);
const ALLOWED_METHODS = 'GET, POST, OPTIONS';
const ALLOWED_HEADERS = 'Content-Type, Authorization, x-signature, x-timestamp, x-nonce, x-key-id, x-tenant-scope';

export function isApprovedPosCorsOrigin(origin) {
  return typeof origin === 'string' && ALLOWED_ORIGIN_SET.has(origin.trim());
}

export function applyPosCors(req, res, next) {
  const origin = typeof req.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  if (origin) {
    res.set('Vary', 'Origin');
    if (ALLOWED_ORIGIN_SET.has(origin)) {
      res.set({
        'Access-Control-Allow-Origin': origin,
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Methods': ALLOWED_METHODS,
        'Access-Control-Allow-Headers': ALLOWED_HEADERS,
        'Access-Control-Max-Age': '600',
      });
    } else if (req.method === 'OPTIONS') {
      return res.status(403).end();
    }
  }
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }
  return next();
}
