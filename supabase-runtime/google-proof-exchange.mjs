// Server exchange for existing approved owners only.
// The runtime must supply Google's pinned OAuth2Client, an isolated Supabase auth client
// per exchange, and a trusted, atomic challenge store. Never accept claims from the browser.
import {createHash,randomBytes} from 'node:crypto';
import {buildGoogleSessionBinding,clientId} from './google-session-policy.mjs';
export {clientId};
const hex=/^[a-f0-9]{64}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const sha=value=>createHash('sha256').update(value,'utf8').digest('hex');
const denied=()=>Object.freeze({ok:false});
const validApp=app=>app==='pos';
const nowSeconds=()=>Math.floor(Date.now()/1000);
export function createGoogleChallenge(app,browserSecret,now=nowSeconds()){
 if(!validApp(app)||!hex.test(browserSecret??'')||!Number.isSafeInteger(now)||now<=0)throw Error('Invalid challenge context');
 const rawNonce=randomBytes(32).toString('hex');
 const id=randomBytes(32).toString('hex');
 const nonce=sha(rawNonce);
 return Object.freeze({app,id,browserHash:sha(browserSecret),rawNonce,nonce,issuedAt:now,expiresAt:now+300,consumed:false});
}
export function publicGoogleChallenge(challenge){
 // Only these fields may leave the challenge broker. The raw nonce remains server-side.
 return {id:challenge.id,nonce:challenge.nonce,expiresAt:challenge.expiresAt};
}
export function createGoogleProofExchange({app,googleClient,createAuthClient,store,report=()=>{},now=nowSeconds}={}){
 if(!validApp(app)||typeof googleClient?.verifyIdToken!=='function'||typeof createAuthClient!=='function'||
    typeof store?.approvedUid!=='function'||typeof store?.claim!=='function'||typeof store?.loadVerifiedSession!=='function'||
    typeof store?.finish!=='function'||typeof store?.abort!=='function')throw Error('Trusted exchange adapters required');
 return async function exchange({id,browserSecret,credential}={}){
  if(!hex.test(id??'')||!hex.test(browserSecret??'')||typeof credential!=='string'||credential.length>16384||!jwt.test(credential))return denied();
  let claim,session,auth,complete=false,stage='RESERVATION';
  try{
   // claim MUST atomically reserve the challenge for this app/browser, reject expired/replayed
   // challenges and return a server-generated reservation id and stored challenge.
   claim=await store.claim({app,id,browserHash:sha(browserSecret),now:now()});
   const c=claim?.challenge;
   if(!claim?.reservation||!c||c.id!==id||c.app!==app||c.browserHash!==sha(browserSecret)||
      c.consumed!==false||!hex.test(c.rawNonce??'')||sha(c.rawNonce)!==c.nonce||
      !Number.isSafeInteger(c.issuedAt)||!Number.isSafeInteger(c.expiresAt)||
      c.issuedAt>now()||c.expiresAt<=now()||c.expiresAt-c.issuedAt>300)return denied();
   stage='GOOGLE_SIGNATURE';
   const ticket=await googleClient.verifyIdToken({idToken:credential,audience:clientId});
   stage='GOOGLE_CLAIMS';
   const google=ticket?.getPayload();
   if(!google||!['https://accounts.google.com','accounts.google.com'].includes(google.iss)||
      google.aud!==clientId||(google.azp!==undefined&&google.azp!==clientId)||
      google.email_verified!==true||google.nonce!==c.nonce||
      !/^[0-9]{1,64}$/.test(google.sub??'')||!Number.isSafeInteger(google.iat)||
      !Number.isSafeInteger(google.exp)||google.iat<c.issuedAt||google.iat>now()+30||google.exp<=now())return denied();
   if(typeof google.email!=='string'||!google.email||typeof google.sub!=='string'||google.exp<=google.iat)return denied();
   stage='OWNER_CHECK';
   const approved=await store.approvedUid(google.sub,sha(google.email.toLowerCase()));
   if(!approved)return denied();
   // Exchange the SAME verified credential on the server, not a client-selected Supabase session.
   stage='PROVIDER_EXCHANGE';
   auth=await createAuthClient();
   const result=await auth.auth.signInWithIdToken({provider:'google',token:credential,nonce:c.rawNonce});
   session=result?.data?.session;
   if(result?.error||typeof session?.access_token!=='string'||typeof session?.refresh_token!=='string')return denied();
   // loadVerifiedSession must verify JWT + online user + database session/identity/membership.
   stage='SESSION_PROOF';
   const evidence=await store.loadVerifiedSession({app,accessToken:session.access_token});
   const m=evidence?.membership,s=evidence?.session;
   if(!m||m.userId!==approved||s?.aal!=='aal1'||m.status!=='active'||m.role!=='OWNER'||m.organizationId!=='paanagam'||m.outletId!=='branch_valayapatty'||m.userId!==s?.sub)return denied();
   stage='BINDING_CHECK';
   const binding=buildGoogleSessionBinding({app,session:s,google,identity:evidence.identity,challenge:c,now:now()});
   if(!binding)return denied();
   // finish MUST atomically revalidate membership/session/identity, consume reservation
   // and insert binding. A false return or exception never grants access.
   stage='BINDING_COMMIT';
   if(await store.finish({app,id,reservation:claim.reservation,binding})!==true)return denied();
   complete=true;
   return {ok:true,accessToken:session.access_token,refreshToken:session.refresh_token};
  }catch{return denied();}
  finally{
   // Only internal fixed labels. No provider errors, request data or identities.
   if(!complete){try{report(stage);}catch{/* diagnostics must never block cleanup */}}
   if(!complete&&claim?.reservation){try{await store.abort({app,id,reservation:claim.reservation});}catch{/* fail closed; reservation must expire */}}
   if(!complete&&session&&auth){try{await auth.auth.signOut({scope:'local'});}catch{/* never disclose failed session */}}
  }
 };
}
