// Operator-run read-only signed probe. Run in a trusted environment with the
// approved POS origin and existing PBOS signing secret already injected.
import {createHash,createHmac,randomUUID} from 'node:crypto';
const keyId='pbos-pos-export-v1', scope='paanagam-cafe:valayapatty-namakkal';
const prefix='/api/v1/intelligence-export/';
const cacheSafe=r=>/(?:^|,)\s*no-store(?:\s*,|$)/i.test(r.headers.get('cache-control')??'');
async function readSmallJson(response) {
  if(!response.body||!/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type')??'')){
    await response.body?.cancel().catch(()=>{});
    throw Error('Unexpected response content type.');
  }
  const reader=response.body.getReader(),chunks=[];
  let size=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>65536)throw Error('Unexpected response size.');
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
export async function probeSignedPos(origin,secret,request=fetch) {
  const base=new URL(origin);
  if(base.protocol!=='https:'||base.username||base.password||base.pathname!=='/'||base.search||base.hash||typeof secret!=='string'||!secret.trim())throw Error('Approved HTTPS root origin and signing credential required.');
  const call=async dataset=>{
    const target=new URL(prefix+dataset,base),timestamp=String(Math.floor(Date.now()/1000)),nonce=randomUUID();
    const canonical=[timestamp,nonce,keyId,scope,'GET',target.pathname,createHash('sha256').update('').digest('hex')].join('.');
    return request(target.toString(),{method:'GET',headers:{Accept:'application/json','x-timestamp':timestamp,'x-nonce':nonce,'x-key-id':keyId,'x-tenant-scope':scope,'x-signature':createHmac('sha256',secret.trim()).update(canonical).digest('hex')},redirect:'error',signal:AbortSignal.timeout(10000),cache:'no-store'});
  };
  const handshake=await call('handshake');
  let identity=null;
  try{if(handshake.status===200)identity=await readSmallJson(handshake);else await handshake.body?.cancel();}catch{}
  const contractVerified=handshake.status===200&&cacheSafe(handshake)&&identity?.status==='ok'&&identity.service==='paanagam-ai-pos'&&identity.orgId==='paanagam-cafe'&&identity.outletId==='valayapatty-namakkal'&&identity.timezone==='Asia/Kolkata'&&identity.currency==='INR'&&identity.monetaryUnit==='integer_paise'&&identity.readOnly===true&&identity.exportContractVersion===1&&identity.authentication?.scheme==='HMAC-SHA256'&&identity.authentication?.keyId===keyId&&identity.authentication?.timestampToleranceSeconds===300;
  const datasets={sales:null,inventory:null};
  if(contractVerified)for(const dataset of Object.keys(datasets)){
    let httpStatus=null;
    try{
      const r=await call(dataset);
      httpStatus=r.status;
      let body=null;
      if(r.status===503)body=await readSmallJson(r);else await r.body?.cancel();
      const capability=identity[dataset+'Export'];
      datasets[dataset]={httpStatus:r.status,unavailableContractVerified:r.status===503&&cacheSafe(r)&&body?.status==='unavailable'&&body?.dataset===dataset&&capability?.status==='unavailable'&&capability?.authoritative===false};
    }catch{datasets[dataset]={httpStatus,unavailableContractVerified:false};}
  }
  return {checkedAt:new Date().toISOString(),handshakeHttpStatus:handshake.status,contractVerified,replayProtection:contractVerified&&['firestore_atomic','instance_local'].includes(identity?.authentication?.replayProtection)?identity.authentication.replayProtection:'unverified',sharedReplayVerified:false,datasets,failClosedContractVerified:contractVerified&&Object.values(datasets).every(x=>x?.unavailableContractVerified===true),authoritativeExportsVerified:false,productionClearance:false};
}
import {pathToFileURL} from 'node:url';
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const result=await probeSignedPos(process.env.PAANAGAM_POS_EXPORT_BASE_URL??'',process.env.PAANAGAM_POS_EXPORT_HMAC_SECRET??'');
    console.log(JSON.stringify(result,null,2));
    if(!result.failClosedContractVerified)process.exitCode=1;
  }catch{console.error('Signed POS probe could not complete; verify authorized origin, runtime credential and connectivity.');process.exitCode=1;}
}
