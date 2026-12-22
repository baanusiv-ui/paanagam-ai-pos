// Browser integration seam for the Google Identity Services button. No URL tokens,
// raw nonce or access/refresh tokens in logs, localStorage, or navigation history.
const hex=/^[a-f0-9]{64}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
export function createGoogleOwnerBrowser({client,fetcher=globalThis.fetch,now=()=>Math.floor(Date.now()/1000)}={}){
 if(typeof fetcher!=='function'||typeof client?.auth?.setSession!=='function')throw Error('Browser authentication adapters required');
 let challenge=null,busy=false;
 async function post(op,body){
  const r=await fetcher('/api/candidate/google-owner/'+op,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!r.ok)throw Error('Google owner login unavailable');
  const v=await r.json();if(v?.ok!==true)throw Error('Google owner login unavailable');return v;
 }
 return {
  async prepare(){
   if(busy)throw Error('Google owner login busy');busy=true;challenge=null;
   try{const v=await post('challenge',{});if(!hex.test(v.id??'')||!hex.test(v.nonce??'')||!Number.isSafeInteger(v.expiresAt)||v.expiresAt<=now()||v.expiresAt>now()+300)throw Error('Invalid Google challenge');challenge={id:v.id,expiresAt:v.expiresAt};return {nonce:v.nonce};}finally{busy=false;}
  },
  async acceptCredential(credential){
   if(busy||!challenge||challenge.expiresAt<=now()||typeof credential!=='string'||credential.length>16384||!jwt.test(credential))throw Error('Google challenge unavailable');
   busy=true;const id=challenge.id;challenge=null;
   try{
    const v=await post('exchange',{id,credential});
    if(typeof v.accessToken!=='string'||!jwt.test(v.accessToken)||typeof v.refreshToken!=='string'||!v.refreshToken||v.refreshToken.length>8192)throw Error('Invalid session response');
    const result=await client.auth.setSession({access_token:v.accessToken,refresh_token:v.refreshToken});
    if(result.error||!result.data?.session)throw Error('Google session unavailable');
    return {ok:true};
   }finally{busy=false;}
  }
 };
}
