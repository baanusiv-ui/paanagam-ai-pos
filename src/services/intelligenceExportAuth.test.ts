import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createIntelligenceExportVerifier } from './intelligenceExportAuth';
const secret = 'synthetic-export-fixture';
const now = 1800000000;
const nonce = 'aabbccdd-1234-5678-90ab-123456789abc';
const path = '/api/v1/intelligence-export/handshake';
function fixture(timestamp = now) {
  const headers = {'x-timestamp':String(timestamp),'x-nonce':nonce,'x-key-id':'pbos-pos-export-v1','x-tenant-scope':'paanagam-cafe:valayapatty-namakkal','x-signature':''};
  const canonical = [String(timestamp),nonce,headers['x-key-id'],headers['x-tenant-scope'],'GET',path,createHash('sha256').update('').digest('hex')].join('.');
  headers['x-signature']=createHmac('sha256',secret).update(canonical).digest('hex');
  return {secret,headers,method:'GET',path,body:'',nowSec:now};
}
describe('PBOS signed export authorization',()=>{
  it('accepts the PBOS canonical signature once, rejects replay',()=>{
    const verify=createIntelligenceExportVerifier();
    expect(verify(fixture())).toEqual({ok:true});
    expect(verify(fixture())).toMatchObject({ok:false,status:401});
  });
  it('invalid signature cannot consume an otherwise valid nonce',()=>{
    const verify=createIntelligenceExportVerifier();
    const input=fixture();
    expect(verify({...input,headers:{...input.headers,'x-signature':'0'.repeat(64)}})).toMatchObject({ok:false,status:401});
    expect(verify(input)).toEqual({ok:true});
  });
  it.each([-301,301])('rejects out-of-window timestamp %s',offset=>{
    expect(createIntelligenceExportVerifier()(fixture(now+offset))).toMatchObject({ok:false,status:401});
  });
  it.each(['x-key-id','x-tenant-scope'])('rejects incorrect identity header %s',name=>{
    const input=fixture();
    expect(createIntelligenceExportVerifier()({...input,headers:{...input.headers,[name]:'unknown'}})).toMatchObject({ok:false,status:403});
  });
  it('rejects unsigned query variants, writes and nonempty bodies',()=>{
    for(const change of [{path:path+'?outlet=other'},{method:'POST'},{body:'{}'}]){
      expect(createIntelligenceExportVerifier()({...fixture(),...change})).toMatchObject({ok:false,status:403});
    }
  });
  it('rejects missing credentials and repeated header arrays',()=>{
    const input=fixture();
    expect(createIntelligenceExportVerifier()({...input,secret:''})).toMatchObject({ok:false,status:503});
    expect(createIntelligenceExportVerifier()({...input,headers:{...input.headers,'x-nonce':[nonce,nonce]}})).toMatchObject({ok:false,status:401});
  });
});

describe('empty request framing',()=>{
  it('rejects body-bearing GET framing before claiming the nonce',()=>{
    const verify=createIntelligenceExportVerifier(), input=fixture();
    for(const headers of [{'content-length':'1'},{'transfer-encoding':'chunked'},{'content-length':['0','0']},{'content-length':'invalid'}]){
      expect(verify({...input,headers:{...input.headers,...headers}})).toMatchObject({ok:false,status:403});
    }
    expect(verify({...input,headers:{...input.headers,'content-length':'0'}})).toEqual({ok:true});
  });
  it('rejects invalid local clocks',()=>{
    for(const nowSec of [NaN,Infinity,-1,now+0.5]){
      expect(createIntelligenceExportVerifier()({...fixture(),nowSec})).toMatchObject({ok:false,status:401});
    }
  });
});
