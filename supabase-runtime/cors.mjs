// Strict exact-origin CORS allowlist for the separate POS frontend (AI Studio & production).
// Never use wildcard CORS. Does NOT widen ownerOrigins in google-owner-http.mjs:
// owner authentication endpoints independently enforce same-origin SameSite=Strict for production
// and opt-in Partitioned SameSite=None CHIPS cookies + read-only access for AI Studio previews.
export const AI_STUDIO_PREVIEW_ORIGINS = Object.freeze([
  'https://ais-dev-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app',
  'https://ais-pre-pdjbx44yuet7q2ha7drzd6-628429809448.asia-east1.run.app',
]);

export const APPROVED_POS_CORS_ORIGINS = Object.freeze([
  'https://pos.96degree.co.in',
  'https://paanagam-pos-supabase-candidate.onrender.com',
  ...AI_STUDIO_PREVIEW_ORIGINS,
]);

const ALLOWED_ORIGIN_SET = new Set(APPROVED_POS_CORS_ORIGINS);
const PREVIEW_ORIGIN_SET = new Set(AI_STUDIO_PREVIEW_ORIGINS);
const ALLOWED_METHODS = 'GET, POST, OPTIONS';
const ALLOWED_HEADERS = 'Content-Type, Authorization, x-signature, x-timestamp, x-nonce, x-key-id, x-tenant-scope';

const PREVIEW_READ_ONLY_CASHIER_OPS = new Set([
  'workspace',
  'ownerReview',
  'billingMenu',
  'menuDisplay',
  'stock',
  'movements',
]);

const PREVIEW_READ_ONLY_ADMIN_OPS = new Set([
  'session',
  'catalogue',
  'billingMenu',
  'stock',
  'premixRegister',
  'savedPremixPreview',
  'premixFifoPreview',
  'premixProductionAcceptance',
  'recipeDraftSnapshot',
  'recipeCosting',
]);

export function isApprovedPosCorsOrigin(origin) {
  return typeof origin === 'string' && ALLOWED_ORIGIN_SET.has(origin.trim());
}

export function isPreviewOwnerOrigin(origin) {
  return typeof origin === 'string' && PREVIEW_ORIGIN_SET.has(origin.trim());
}

export function isPreviewReadOnlyAllowed(method, path, body) {
  if (method === 'OPTIONS') return true;
  if (method === 'GET') {
    return ['/config', '/release', '/session'].includes(path);
  }
  if (method !== 'POST') return false;
  if (path === '/google-owner/challenge' || path === '/google-owner/exchange') return true;
  const op = body && typeof body === 'object' && !Array.isArray(body) ? body.op : undefined;
  if (path === '/finance') return op === 'list';
  if (path === '/cashier') return typeof op === 'string' && PREVIEW_READ_ONLY_CASHIER_OPS.has(op);
  if (path === '/owner-admin') return typeof op === 'string' && PREVIEW_READ_ONLY_ADMIN_OPS.has(op);
  return false;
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
