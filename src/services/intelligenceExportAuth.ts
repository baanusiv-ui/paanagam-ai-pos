import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

type ExportAuthResult = { ok: true } | { ok: false; status: 401 | 403 | 503; error: string };
const allowedPaths = new Set(['/api/v1/intelligence-export/handshake','/api/v1/intelligence-export/sales','/api/v1/intelligence-export/inventory']);
const scope = 'paanagam-cafe:valayapatty-namakkal';
const keyId = 'pbos-pos-export-v1';
const maxNonces = 10000;

// Instance-local replay defense. Multi-instance production needs durable shared replay state.
export function createIntelligenceExportVerifier() {
  const nonces = new Map<string, number>();
  return (input: { secret: string; headers: Record<string, unknown>; method: string; path: string; body: string; nowSec?: number }): ExportAuthResult => {
    const secret = input.secret.trim();
    if (!secret) return {ok:false,status:503,error:'Intelligence export signing credential is not configured.'};
    const header = (name: string) => typeof input.headers[name] === 'string' ? input.headers[name] as string : '';
    const timestamp = header('x-timestamp');
    const nonce = header('x-nonce');
    const signature = header('x-signature');
    if (input.method !== 'GET' || !allowedPaths.has(input.path) || input.body !== '') return {ok:false,status:403,error:'Unsupported read-only export request.'};
    if (header('x-tenant-scope') !== scope || header('x-key-id') !== keyId) return {ok:false,status:403,error:'Invalid export identity.'};
    if (!/^\\d{1,12}$/.test(timestamp) || !/^[a-zA-Z0-9_-]{16,128}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(signature)) return {ok:false,status:401,error:'Invalid HMAC authentication headers.'};
    const now = input.nowSec ?? Math.floor(Date.now()/1000);
    const ts = Number(timestamp);
    if (!Number.isSafeInteger(ts) || Math.abs(now-ts)>300) return {ok:false,status:401,error:'HMAC timestamp expired or invalid.'};
    const canonical = [timestamp,nonce,keyId,scope,'GET',input.path,createHash('sha256').update('').digest('hex')].join('.');
    const expected = createHmac('sha256',secret).update(canonical).digest();
    if (!timingSafeEqual(Buffer.from(signature,'hex'),expected)) return {ok:false,status:401,error:'Invalid HMAC signature.'};
    for (const [value,expires] of nonces) if (expires<now) nonces.delete(value);
    if (nonces.has(nonce)) return {ok:false,status:401,error:'HMAC nonce replay detected.'};
    if (nonces.size>=maxNonces) return {ok:false,status:503,error:'Export replay protection capacity reached.'};
    nonces.set(nonce,ts+300);
    return {ok:true};
  };
}
