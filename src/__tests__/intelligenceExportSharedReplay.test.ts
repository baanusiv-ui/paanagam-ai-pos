import {describe,it,expect,vi} from 'vitest';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {createSharedIntelligenceExportVerifier,type ExportAuthInput} from '../services/intelligenceExportAuth';
import {createFirestoreExportNonceClaim} from '../services/intelligenceExportReplayStore';
import {createFirestoreOutboxClient} from '../services/firestoreWhatsAppOutbox';
const now=1797000000,secret='synthetic-replay-fixture';
function signed(nonce=randomUUID(),nowSec=now):ExportAuthInput {
  const path='/api/v1/intelligence-export/handshake';
  const canonical=[nowSec,nonce,'pbos-pos-export-v1','paanagam-cafe:valayapatty-namakkal','GET',path,createHash('sha256').update('').digest('hex')].join('.');
  return {secret,method:'GET',path,body:'',nowSec,headers:{'x-timestamp':String(nowSec),'x-nonce':nonce,'x-key-id':'pbos-pos-export-v1','x-tenant-scope':'paanagam-cafe:valayapatty-namakkal','x-signature':createHmac('sha256',secret).update(canonical).digest('hex')}};
}
describe('shared export replay verifier',()=>{
  it('rejects invalid signatures before touching shared storage',async()=>{
    const claim=vi.fn(async()=>true), verify=createSharedIntelligenceExportVerifier(claim);
    const input=signed();input.headers['x-signature']='0'.repeat(64);
    expect(await verify(input)).toMatchObject({ok:false,status:401});
    expect(claim).not.toHaveBeenCalled();
  });
  it('fails closed on store errors and never falls back to local state',async()=>{
    const verify=createSharedIntelligenceExportVerifier(async()=>{throw Error('fixture-private-output');});
    expect(await verify(signed())).toEqual({ok:false,status:503,error:'Shared export replay protection unavailable.'});
  });
});
const emulator=process.env.FIRESTORE_EMULATOR_HOST;
if(emulator!==undefined&&!/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(emulator))throw Error('Loopback emulator required.');
describe.skipIf(!emulator)('atomic shared export replay (emulator only)',()=>{
  it('accepts one concurrent request across independent verifier instances and reclaims only expired nonces',async()=>{
    const db=createFirestoreOutboxClient('demo-paanagam-pos','(default)');
    const a=createSharedIntelligenceExportVerifier(createFirestoreExportNonceClaim(db));
    const b=createSharedIntelligenceExportVerifier(createFirestoreExportNonceClaim(db));
    const nonce=randomUUID(),input=signed(nonce);
    const results=await Promise.all([a(input),b(input)]);
    expect(results.filter(r=>r.ok)).toHaveLength(1);
    expect(results.filter(r=>!r.ok)).toEqual([{ok:false,status:401,error:'HMAC nonce replay detected.'}]);
    expect(await b(signed(nonce,now+300))).toMatchObject({ok:false,status:401});
    expect(await a(signed(nonce,now+301))).toEqual({ok:true});
  },20000);
});
