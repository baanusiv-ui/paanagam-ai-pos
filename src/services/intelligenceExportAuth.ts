import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

type ExportAuthResult = { ok: true } | { ok: false; status: 401 | 403 | 503; error: string };
const allowedPaths = new Set(['/api/v1/intelligence-export/handshake','/api/v1/intelligence-export/sales','/api/v1/intelligence-export/inventory']);
const scope = 'paanagam-cafe:valayapatty-namakkal';
const keyId = 'pbos-pos-export-v1';
const maxNonces = 10000;

export type ExportAuthInput = { secret: string; headers: Record<string, unknown>; method: string; path: string; body: string; nowSec?: number };
type ValidatedClaim = { ok:true; nonce:string; expiresAtSec:number; nowSec:number };
function validateExportSignature(input: ExportAuthInput): ValidatedClaim | Exclude<ExportAuthResult,{ok:true}> {
    const secret = input.secret.trim();
    if (!secret) return {ok:false,status:503,error:'Intelligence export signing credential is not configured.'};
    const header = (name: string) => typeof input.headers[name] === 'string' ? input.headers[name] as string : '';
    const timestamp = header('x-timestamp');
    const nonce = header('x-nonce');
    const signature = header('x-signature');
    // A GET with an unparsed non-JSON body must not authenticate as an empty body.
    const length=input.headers['content-length'];
    const transfer=input.headers['transfer-encoding'];
    if ((length!==undefined&&length!=='0')||transfer!==undefined) return {ok:false,status:403,error:'Unsupported read-only export request.'};
    if (input.method !== 'GET' || !allowedPaths.has(input.path) || input.body !== '') return {ok:false,status:403,error:'Unsupported read-only export request.'};
    if (header('x-tenant-scope') !== scope || header('x-key-id') !== keyId) return {ok:false,status:403,error:'Invalid export identity.'};
    if (!/^\d{1,12}$/.test(timestamp) || !/^[a-zA-Z0-9_-]{16,128}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(signature)) return {ok:false,status:401,error:'Invalid HMAC authentication headers.'};
    const now = input.nowSec ?? Math.floor(Date.now()/1000);
    const ts = Number(timestamp);
    if (!Number.isSafeInteger(now) || now<0 || !Number.isSafeInteger(ts) || Math.abs(now-ts)>300) return {ok:false,status:401,error:'HMAC timestamp expired or invalid.'};
    const canonical = [timestamp,nonce,keyId,scope,'GET',input.path,createHash('sha256').update('').digest('hex')].join('.');
    const expected = createHmac('sha256',secret).update(canonical).digest();
    if (!timingSafeEqual(Buffer.from(signature,'hex'),expected)) return {ok:false,status:401,error:'Invalid HMAC signature.'};
    return {ok:true,nonce,expiresAtSec:ts+300,nowSec:now};
}

// Local mode remains for isolated development and existing handshake compatibility.
export function createIntelligenceExportVerifier() {
  const nonces = new Map<string, number>();
  return (input: ExportAuthInput): ExportAuthResult => {
    const claim = validateExportSignature(input);
    if (claim.ok === false) return claim;
    const {nonce,expiresAtSec,nowSec:now}=claim;
    for (const [value,expires] of nonces) if (expires<now) nonces.delete(value);
    if (nonces.has(nonce)) return {ok:false,status:401,error:'HMAC nonce replay detected.'};
    if (nonces.size>=maxNonces) return {ok:false,status:503,error:'Export replay protection capacity reached.'};
    nonces.set(nonce,expiresAtSec);
    return {ok:true};
  };
}

export type SharedNonceClaim = (claim: {nonce:string;expiresAtSec:number;nowSec:number}) => Promise<boolean>;

// The store must atomically claim a nonce across all instances. Never fall back
// to local replay state when shared protection is unavailable.
export function createSharedIntelligenceExportVerifier(claimNonce: SharedNonceClaim) {
  return async (input: ExportAuthInput): Promise<ExportAuthResult> => {
    const claim=validateExportSignature(input);
    if(claim.ok===false)return claim;
    try {
      if(!await claimNonce(claim))return {ok:false,status:401,error:'HMAC nonce replay detected.'};
      return {ok:true};
    } catch {
      return {ok:false,status:503,error:'Shared export replay protection unavailable.'};
    }
  };
}
