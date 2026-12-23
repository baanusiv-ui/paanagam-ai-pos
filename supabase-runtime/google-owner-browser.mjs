// Browser integration seam for the Google Identity Services button. No URL tokens,
// raw nonce or access/refresh tokens in logs, localStorage, or navigation history.
const hex=/^[a-f0-9]{64}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const codes=new Set(['ORIGIN_DENIED','SITE_DENIED','RATE_LIMIT','COOKIE_MISSING','EXCHANGE_DENIED',
 'BROKER_UNAVAILABLE','REQUEST_INVALID','CHALLENGE_INVALID','CHALLENGE_EXPIRED','CALLBACK_INVALID',
 'SESSION_INSTALL','NETWORK','GIS_INIT','GIS_LOAD','GIS_TIMEOUT','SESSION_CHECK']);
const failure=code=>Object.assign(Error('Google owner login unavailable'),{code});
export const googleReason=(error,fallback)=>codes.has(error?.code)?error.code:fallback;
export function createGoogleOwnerBrowser({client,fetcher=globalThis.fetch,now=()=>performance.now()/1000}){
 if(typeof fetcher!=='function'||typeof client?.auth?.setSession!=='function')throw failure('SESSION_INSTALL');
 let challenge=null,busy=false;
 async function post(op,body){
  let r,v;
  try{
   r=await fetcher('/api/candidate/google-owner/'+op,{method:'POST',credentials:'same-origin',cache:'no-store',
    redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   v=await r.json();
  }catch{throw failure('NETWORK');}
  if(!r.ok||v?.ok!==true)throw failure(googleReason(v,'BROKER_UNAVAILABLE'));
  return v;
 }
 return {
  async prepare(){
   if(busy)throw failure('CHALLENGE_INVALID');
   busy=true;challenge=null;
   try{
    // Compare server timestamps to each other. Charge network time against
    // the lifetime using a monotonic clock. SQL still enforces absolute expiry.
    const start=now(),v=await post('challenge',{});
    if(!hex.test(v.id??'')||!hex.test(v.nonce??'')||!Number.isSafeInteger(v.issuedAt)||v.issuedAt<=0||
       !Number.isSafeInteger(v.expiresAt)||v.expiresAt-v.issuedAt!==300)throw failure('CHALLENGE_INVALID');
    const deadline=start+300;
    if(now()>=deadline)throw failure('CHALLENGE_EXPIRED');
    challenge={id:v.id,deadline};
    return {nonce:v.nonce};
   }finally{busy=false;}
  },
  async acceptCredential(credential){
   if(busy||!challenge||challenge.deadline<=now())throw failure('CHALLENGE_EXPIRED');
   if(typeof credential!=='string'||credential.length>16384||!jwt.test(credential))throw failure('CALLBACK_INVALID');
   busy=true;const id=challenge.id;challenge=null;
   try{
    const v=await post('exchange',{id,credential});
    if(typeof v.accessToken!=='string'||!jwt.test(v.accessToken)||typeof v.refreshToken!=='string'||!v.refreshToken||v.refreshToken.length>8192)throw failure('SESSION_INSTALL');
    let result;
    try{result=await client.auth.setSession({access_token:v.accessToken,refresh_token:v.refreshToken});}
    catch{throw failure('SESSION_INSTALL');}
    if(result.error||!result.data?.session)throw failure('SESSION_INSTALL');
    return {ok:true};
   }finally{busy=false;}
  }
 };
}
