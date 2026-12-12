import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac} from 'node:crypto';
import {probeSignedPos} from '../scripts/pos-signed-runtime-probe.mjs';
const origin='https://pos.example.invalid',secret='synthetic-probe-fixture';
const unavailable={status:'unavailable',authoritative:false};
const identity={status:'ok',service:'paanagam-ai-pos',orgId:'paanagam-cafe',outletId:'valayapatty-namakkal',currency:'INR',timezone:'Asia/Kolkata',monetaryUnit:'integer_paise',readOnly:true,exportContractVersion:1,authentication:{scheme:'HMAC-SHA256',keyId:'pbos-pos-export-v1',timestampToleranceSeconds:300,replayProtection:'instance_local'},salesExport:unavailable,inventoryExport:unavailable};
function setup(options={}) {
  const calls=[];
  const request=async(url,init)=>{
    const path=new URL(url).pathname,dataset=path.split('/').at(-1),h=init.headers;
    const canonical=[h['x-timestamp'],h['x-nonce'],h['x-key-id'],h['x-tenant-scope'],'GET',path,createHash('sha256').update('').digest('hex')].join('.');
    assert.equal(new URL(url).origin,origin);
    assert.equal(init.redirect,'error');assert.equal(init.method,'GET');
    assert.equal(h['x-signature'],createHmac('sha256',secret).update(canonical).digest('hex'));
    calls.push({dataset,nonce:h['x-nonce']});
    if(dataset==='handshake')return Response.json(options.identity??identity,{status:200,headers:{'cache-control':options.cache??'no-store'}});
    if(options.unreachable===dataset)throw Error('fixture network failure');
    return Response.json({status:'unavailable',dataset:options.wrongDataset===dataset?'other':dataset},{status:options.success===dataset?200:503,headers:{'cache-control':'no-store'}});
  };
  return {calls,request};
}
test('signed probe verifies fail-closed contract but never clears production',async()=>{
  const s=setup(),r=await probeSignedPos(origin,secret,s.request);
  assert.equal(r.failClosedContractVerified,true);
  assert.equal(r.productionClearance,false);
  assert.equal(r.authoritativeExportsVerified,false);
  assert.equal(new Set(s.calls.map(c=>c.nonce)).size,3);
});
test('wrong outlet or cacheable handshake stops before dataset requests',async()=>{
  for(const options of [{identity:{...identity,outletId:'other'}},{cache:'public'}]){
    const s=setup(options),r=await probeSignedPos(origin,secret,s.request);
    assert.equal(r.contractVerified,false);assert.equal(s.calls.length,1);
  }
});
test('unexpected successful status, wrong dataset or network failure cannot clear gate',async()=>{
  for(const options of [{success:'sales'},{wrongDataset:'inventory'},{unreachable:'sales'}]){
    const s=setup(options),r=await probeSignedPos(origin,secret,s.request);
    assert.equal(r.contractVerified,true);assert.equal(r.failClosedContractVerified,false);assert.equal(r.productionClearance,false);
    assert.equal(s.calls.length,3);
  }
});
test('rejects unsafe origin or empty secret before making a request',async()=>{
  const s=setup();
  for(const base of ['http://pos.example.invalid','https://pos.example.invalid/other','https://pos.example.invalid/?a=b'])await assert.rejects(probeSignedPos(base,secret,s.request));
  await assert.rejects(probeSignedPos(origin,'',s.request));
  assert.equal(s.calls.length,0);
});

test('recognizes shared replay declaration without treating it as runtime evidence',async()=>{
 const s=setup({identity:{...identity,authentication:{...identity.authentication,replayProtection:'firestore_atomic'}}});
 const r=await probeSignedPos(origin,secret,s.request);
 assert.equal(r.replayProtection,'firestore_atomic');
 assert.equal(r.sharedReplayVerified,false);
 assert.equal(r.productionClearance,false);
});
test('rejects non-JSON handshake and retains dataset HTTP status on malformed body',async()=>{
 const s=setup();
 const wrongType=async(url,init)=>{
  const r=await s.request(url,init);
  if(new URL(url).pathname.endsWith('/handshake'))return new Response(await r.text(),{status:200,headers:{'cache-control':'no-store','content-type':'text/plain'}});
  return r;
 };
 const invalid=await probeSignedPos(origin,secret,wrongType);
 assert.equal(invalid.contractVerified,false);
 assert.equal(s.calls.length,1);
 const t=setup();
 const malformed=async(url,init)=>{
  const r=await t.request(url,init);
  return new URL(url).pathname.endsWith('/sales')?new Response('{',{status:503,headers:{'cache-control':'no-store','content-type':'application/json'}}):r;
 };
 const result=await probeSignedPos(origin,secret,malformed);
 assert.deepEqual(result.datasets.sales,{httpStatus:503,unavailableContractVerified:false});
 assert.equal(result.failClosedContractVerified,false);
});
