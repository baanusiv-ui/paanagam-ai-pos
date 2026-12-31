import {OwnerAdmin,adminRequest} from './plugins/express-cashier/OwnerAdmin';
import {createGoogleOwnerBrowser,googleReason} from '../supabase-runtime/google-owner-browser.mjs';
import {showOwnerPreview,showVerifiedOwnerAdministration} from './ownerPreview';
import {OpeningRegister} from './plugins/express-cashier/OpeningRegister';
import {OwnerHome} from './plugins/finance/OwnerHome';
import React,{useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createCandidateBrowserClient} from '../supabase-runtime/browser.mjs';
import {beginGoogleSignIn,completeGoogleCallback} from '../supabase-runtime/google-login.mjs';
import {registerPwa} from './pwa-register';
import './supabase-candidate.css';
type Client=ReturnType<typeof createCandidateBrowserClient>;
type Access={ownerEnrollment?:boolean;enroll?:boolean;pending?:boolean;expressEnabled?:boolean;ok:boolean;role?:string;aal?:string};
const verifiedError='Authentication or verification failed. Check your credentials or contact the administrator.';
class MfaFailure extends Error {}
const expired='Session expired. Please sign in again.';
type Factor={id:string;status:string;factor_type?:string};
type SessionResult={session:{access_token:string;expires_at?:number}|null};
type AuthResponse<T>={data:T|null;error?:unknown};
async function checked<T>(request:()=>Promise<AuthResponse<T>>,message:string):Promise<AuthResponse<T>>{
 try{
  const result=await request();
  if(result.error)throw result.error;
  return result;
 }catch(error){
  const failure=error as {status?:number;code?:string};
  throw new MfaFailure(failure?.status===401||['session_not_found','refresh_token_not_found','session_expired'].includes(failure?.code??'')?expired:message);
 }
}
const rememberKey='paanagam-pos-private-browser-v1';
// Opt-in only for the restricted owner preview. This stores the SDK session, not a
// new credential or authorization grant; the server still requires live owner AAL2.
function privateBrowserStorage(ownerPreview:boolean){
 try{
  if(ownerPreview&&localStorage.getItem(rememberKey)==='yes')return localStorage;
 }catch{/* storage blocked: keep tab-only behavior */}
 return sessionStorage;
}
function changePrivateBrowser(remember:boolean){
 try{
  if(remember)localStorage.setItem(rememberKey,'yes');
  else localStorage.removeItem(rememberKey);
  // Reinitialize the SDK with a single storage backend before starting OAuth.
  location.reload();
 }catch{throw new MfaFailure('Browser storage is unavailable. Use normal sign-in.');}
}
function CandidateAuth({client,googlePreview,ownerPreview,remembered}:{client:Client;googlePreview:boolean;ownerPreview:boolean;remembered:boolean}){
 const verifying=useRef(false);
 const generation=useRef(0);
 const [signed,setSigned]=useState(false),[revision,setRevision]=useState(0),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[message,setMessage]=useState('Checking session…'),[busy,setBusy]=useState(false),[access,setAccess]=useState<Access|null>(null),[factor,setFactor]=useState(''),[code,setCode]=useState('');
 const [qr,setQr]=useState('');
 const [ready,setReady]=useState(false);
 const [needsPassword,requirePassword]=useState(false);
 const [invite,setInvite]=useState(''),[newPassword,change]=useState(''),[secret,setSecret]=useState('');
 const token=useCallback(async()=>{const r=await client.auth.getSession();return r.error?null:r.data.session?.access_token??null;},[client]);
 useEffect(()=>{
  let active=true;
  const {data:{subscription}}=client.auth.onAuthStateChange((event:string,session:unknown)=>{if(active){if(event==='SIGNED_OUT'||!session){generation.current++;requirePassword(false);setSecret('');setQr('');setAccess(null);setCode('');setFactor('');setSigned(false);}else{setSigned(true);if(!verifying.current&&(event==='SIGNED_IN'||event==='MFA_CHALLENGE_VERIFIED'))setRevision(x=>x+1);}}});
  void(async()=>{
   try{
    await completeGoogleCallback(client,location,history,'',googlePreview);
    const r=await client.auth.getSession();if(r.error)throw r.error;if(active){setSigned(Boolean(r.data.session));setMessage('');}
   }catch{if(active)setMessage(verifiedError);}finally{if(active)setReady(true);}
  })();
  return()=>{active=false;subscription.unsubscribe();};
 },[client,googlePreview]);
 useEffect(()=>{
  let alive=true;setAccess(null);if(!signed)return;
  const initial=generation.current;
  void(async()=>{
   try{
    const t=await token();if(!t){if(alive)setMessage(expired);return;}
    const r=await fetch('/api/candidate/session',{cache:'no-store',credentials:'omit',headers:{Authorization:'Bearer '+t}});
    const v=await r.json() as Access;
    if(alive&&initial===generation.current&&!verifying.current)setAccess(r.ok&&v.ok&&(!ownerPreview||(v.role==='OWNER'&&v.aal==='aal2'))?v:{ok:false,ownerEnrollment:r.status===403&&v.ok===false&&v.ownerEnrollment===true,enroll:v.enroll,pending:v.pending});
   }catch{if(alive&&initial===generation.current)setAccess({ok:false});}
  })();
  return()=>{alive=false;};
 },[signed,revision,token,ownerPreview]);
 const action=async(fn:()=>Promise<void>)=>{if(busy)return;setBusy(true);setMessage('');try{await fn();}catch(error){setMessage(error instanceof MfaFailure?error.message:verifiedError);}finally{setBusy(false);}};
 const login=(e:React.FormEvent)=>{e.preventDefault();void action(async()=>{const r=await client.auth.signInWithPassword({email:email.trim(),password});setPassword('');if(r.error)throw r.error;});};
 const googleLogin=()=>void action(async()=>{if(!googlePreview)throw Error('Google preview disabled');await beginGoogleSignIn(client,window.location.origin);});
 const accept=(e:React.FormEvent)=>{e.preventDefault();void action(async()=>{
  const response=await fetch('https://dmazzhiyljwxwthkzsuv.supabase.co/functions/v1/pos-staff-claim',{
   method:'POST',credentials:'omit',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:invite.trim()})});
  setInvite('');
  const result=await response.json();
  if(!response.ok)throw Error();
  if(result.existing){change('');setMessage('Invitation claimed. Sign in with your existing account.');return;}
  if(!result.hash)throw Error();
  const verified=await client.auth.verifyOtp({type:'invite',token_hash:result.hash});
  if(verified.error)throw verified.error;
  requirePassword(true);
  setMessage('Choose a new password to finish setup.');
 });};
 const savePassword=(e:React.FormEvent)=>{e.preventDefault();void action(async()=>{
  const update=await client.auth.updateUser({password:newPassword});
  change('');
  if(update.error){setMessage('Password setup failed. Keep this tab open and retry password setup.');return;}
  requirePassword(false);setMessage('Password set. Owners and managers must now set up an authenticator; cashiers and inventory staff wait for owner activation.');
 });};
 const beginMfa=()=>void action(async()=>{
  const attempt=generation.current;
  const session=await checked<SessionResult>(()=>client.auth.getSession(),'Unable to check your session. Try again.');
  const current=session.data?.session;
  if(!current?.access_token||(current.expires_at!=null&&current.expires_at*1000<=Date.now()))throw new MfaFailure(expired);
  const r=await checked<{totp?:Factor[];all?:Factor[]}>(()=>client.auth.mfa.listFactors(),'Could not load authenticators. Check your connection and retry.');
  if(attempt!==generation.current)throw new MfaFailure(expired);
  const {totp,all}=r.data??{};
  if(!Array.isArray(totp)&&!Array.isArray(all))throw new MfaFailure('Invalid authenticator response. Try again.');
  const ids=new Set<string>();
  for(const f of Array.isArray(totp)?totp:[]){
   if(f?.status==='verified'&&(f.factor_type===undefined||f.factor_type==='totp')&&typeof f.id==='string'&&f.id.trim())ids.add(f.id);
  }
  for(const f of Array.isArray(all)?all:[]){
   if(f?.status==='verified'&&f.factor_type==='totp'&&typeof f.id==='string'&&f.id.trim())ids.add(f.id);
  }
  const [verified]=ids;
  if(verified){setFactor(verified);return;}
  const setup=access?.ownerEnrollment===true;
  if((setup||(!ownerPreview&&access?.enroll))&&Array.isArray(totp)&&Array.isArray(all)){
   if(setup){
    const response=await fetch('/api/candidate/session',{cache:'no-store',credentials:'omit',headers:{Authorization:'Bearer '+current.access_token}});
    if(response.status===401)throw new MfaFailure(expired);
    const permission=await response.json() as Access;
    if(response.status!==403||permission.ok!==false||permission.ownerEnrollment!==true)
     throw new MfaFailure('Authenticator setup is no longer authorized. Sign in again.');
    if(attempt!==generation.current||await token()!==current.access_token)throw new MfaFailure(expired);
   }
   // An unfinished setup has no retrievable secret. Enroll a fresh, uniquely named
   // TOTP and let Supabase retire incomplete factors on verification. Never unenroll.
   const enrollment=await checked<{id:string;totp:{secret:string;qr_code:string}}>(
    ()=>client.auth.mfa.enroll({factorType:'totp',issuer:'Paanagam POS',friendlyName:'POS '+crypto.randomUUID()}),
    'Authenticator setup failed. Retry or contact the administrator.');
   if(attempt!==generation.current)throw new MfaFailure(expired);
   const details=enrollment.data?.totp;
   if(!enrollment.data?.id||!details?.secret)throw new MfaFailure('Authenticator setup failed. Try again.');
   if(details.qr_code?.startsWith('data:image/svg+xml;utf-8,')){
    const svg=details.qr_code.slice('data:image/svg+xml;utf-8,'.length);
    setQr('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg));
   }
   setSecret(details.secret);setFactor(enrollment.data.id);return;
  }
  throw new MfaFailure('No verified TOTP authenticator found. Check the signed-in account or contact the administrator.');
 });
 const verifyMfa=(e:React.FormEvent)=>{e.preventDefault();void action(async()=>{
  if(!factor||!/^\d{6}$/.test(code))throw new MfaFailure('Enter a six-digit code.');
  const attempt=++generation.current;
  verifying.current=true;
  setCode('');
  try{
   await checked(()=>client.auth.mfa.challengeAndVerify({factorId:factor,code}),'Authenticator verification failed. Check the code and retry.');
   setSecret('');setQr('');
   const refreshed=await checked<SessionResult>(()=>client.auth.refreshSession(),'Session refresh failed. Sign in again.');
   const t=refreshed.data?.session?.access_token;
   if(!t||attempt!==generation.current)throw new MfaFailure(expired);
   const level=await checked<{currentLevel:string|null}>(()=>client.auth.mfa.getAuthenticatorAssuranceLevel(t),'Unable to confirm MFA assurance. Sign in again.');
   if(level.data?.currentLevel!=='aal2')throw new MfaFailure('AAL2 verification incomplete. Sign in again.');
   let res:Response,v:Access;
   try{
    res=await fetch('/api/candidate/session',{cache:'no-store',credentials:'omit',headers:{Authorization:'Bearer '+t}});
    v=await res.json();
   }catch{throw new MfaFailure('Outlet authorization service unavailable. Retry sign-in.');}
   if(attempt!==generation.current||res.status===401)throw new MfaFailure(expired);
   if(res.status>=500)throw new MfaFailure('Outlet authorization service unavailable. Retry sign-in.');
   if(!ownerPreview&&v.pending){setAccess({ok:false,pending:true});setFactor('');return;}
   if(!res.ok||!v.ok||v.aal!=='aal2'||(ownerPreview&&v.role!=='OWNER'))throw new MfaFailure('Access denied for this outlet. Check your account with the administrator.');
   setFactor('');setAccess(v);
  }finally{verifying.current=false;}
 });};
 const signout=()=>void action(async()=>{setAccess(null);setCode('');setFactor('');setSecret('');setQr('');const r=await client.auth.signOut({scope:'local'});if(r.error)throw r.error;setSigned(false);setAccess(null);setFactor('');});
 if(needsPassword&&signed)return <main className="auth"><h1>Set staff password</h1>
 <form onSubmit={savePassword}><label>New password (at least 12 characters)<input type="password" minLength={12} maxLength={72} autoComplete="new-password" required value={newPassword} onChange={e=>change(e.target.value)}/></label>
 <button disabled={busy}>Save password</button></form><p role="status">{message}</p></main>;
 if(access?.ok&&access.role==='OWNER'&&access.aal==='aal2')return <OwnerHome token={token} logout={signout} expressEnabled={access.expressEnabled===true}/>;
 if(access?.ok&&access.expressEnabled&&access.role==='BRANCH_MANAGER'&&access.aal==='aal2')return <OwnerHome manager token={token} logout={signout} expressEnabled/>;
 if(access?.ok&&access.expressEnabled)return <OpeningRegister token={token} logout={signout}/>;
 return <main className="auth">
 <h1>Paanagam POS</h1><p className="notice">Valayapatty · {ownerPreview?'Restricted owner preview. Verified owners can record direct purchases. Billing remains disabled.':'Confirmed entries change real outlet records. Use only verified amounts.'}</p>
 {!signed?<>{ownerPreview&&ready&&<label><input type="checkbox" checked={remembered} disabled={busy} onChange={e=>{const selected=e.target.checked;void action(async()=>changePrivateBrowser(selected));}}/> Keep me signed in on this private browser</label>}{ownerPreview&&ready&&<p>Only use this on your own locked device. Sign out to remove the saved session. New or expired sessions still require verification.</p>}{googlePreview&&<><button type="button" disabled={busy} onClick={googleLogin}>Continue with Google (preview)</button><p>Use your approved POS account. Existing role-specific verification remains required during transition.</p></>}<form onSubmit={login}><label>Email<input required autoComplete="username" type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input required autoComplete="current-password" type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button disabled={busy}>Sign in</button></form><details><summary>Accept invitation</summary>
 <form onSubmit={accept}><label>Private invitation code<input autoComplete="off" required pattern="[a-f0-9]{64}" value={invite} onChange={e=>setInvite(e.target.value)}/></label>

 <p>Existing accounts keep their current password.</p><button disabled={busy}>Accept invitation</button></form></details></>:
 <><button disabled={busy} onClick={signout}>Sign out</button>
  {!access?.pending&&<button disabled={busy||!!factor} onClick={beginMfa}>{access?.ownerEnrollment?'Set up authenticator':access?.enroll?'Set up or verify authenticator':'Verify existing authenticator'}</button>}
 {qr&&<img src={qr} alt="Scan this QR code with your authenticator app" width={220} height={220} style={{maxWidth:'100%',height:'auto'}}/>}
 {secret&&<p>Enter this private setup key in your authenticator app. <code style={{overflowWrap:'anywhere'}}>{secret}</code></p>}
 {factor&&<form onSubmit={verifyMfa}><label>Six-digit authenticator code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label><button disabled={busy}>Verify MFA</button></form>}
 {access?.ok?<p>Verified POS membership: {access.role} · {access.aal}</p>:<p>{access?.pending?'Setup complete. Sign out and sign in again after the owner activates your access.':'Owners and managers must verify their authenticator to continue.'}</p>}
 {access?.ok&&<p>Outlet membership verified.</p>}
 {access?.ok&&<p>Billing and other business modules remain disabled in this candidate.</p>}
 </>}
 <p role="status">{message}</p>
 </main>;
}
type GoogleId={
 initialize:(opts:{client_id:string;nonce:string;auto_select:false;callback:(r:{credential:string})=>void})=>void;
 renderButton:(target:HTMLElement,opts:Record<string,string>)=>void;
 disableAutoSelect:()=>void;
};
const identity=()=> (window as Window & {google?:{accounts:{id:GoogleId}}}).google?.accounts.id;
function PairPhone({challenge,token}:{challenge:string;token:()=>Promise<string|null>}){
 const [message,set]=useState('');
 const biometric=new URLSearchParams(location.search).get('biometric')==='1';
 const revoke=challenge==='revoke';
 async function approve(){
  set('Verifying…');
  try{
   const access=await token();
   if(!access)throw Error();
   const r=await fetch('/api/candidate/mobile/'+(revoke?'revoke':'approve'),{method:'POST',credentials:'omit',headers:{Authorization:'Bearer '+access,'Content-Type':'application/json'},body:JSON.stringify({challenge,biometric})});
   const data=await r.json();
   if(!r.ok||!data.ok)throw Error();
   if(revoke){set('Phone access revoked.');return;}
   set('Return to the app and enter '+data.code+' within 90 seconds. Never share this code.');
  }catch{set('Pairing unavailable. Check the Android service and sign in again.')}
 }
 return <main className="auth"><h1>Connect Paanagam Android</h1>
 {revoke?<p>Remove the enrolled Android phone from your owner account.</p>:<p>Only approve your own phone. This permits ingredient lookup and posting purchases, daily expenses and capital. {biometric?'This phone replaces your previous phone and can sign in with biometrics until revoked.':'Access expires within one hour.'}</p>}
 {!revoke&&<p>Match this device code in the app: <strong>{challenge.slice(0,8)}</strong></p>}
 <button disabled={!!message} onClick={approve}>{revoke?'Revoke phone':biometric?'Enroll this phone':'Approve this phone'}</button><p role="status">{message}</p></main>;
}
function GoogleOwner({client,clientId}:{client:Client;clientId:string}){
 const [reason,setReason]=useState("SESSION_CHECK");
 const target=useRef<HTMLDivElement>(null);
 const [state,setState]=useState<'checking'|'login'|'dashboard'|'admin'|'error'>('checking');
 const [cashEnabled,enableCash]=useState(false);
 const [cashier,showCashier]=useState(false);
 const [ownerTools,enableTools]=useState(false);
 useEffect(()=>{
  if(state==='admin'||(state==='dashboard'&&ownerTools))showVerifiedOwnerAdministration(state==='dashboard'&&cashEnabled);
  else showOwnerPreview(false);
  return ()=>showOwnerPreview(false);
 },[state,ownerTools,cashEnabled]);
 const epoch=useRef(0);
 const token=useCallback(async()=>{
  const r=await client.auth.getSession();
  return r.error?null:r.data.session?.access_token??null;
 },[client]);
 const logout=useCallback(async()=>{
  setReason("SESSION_CHECK");
  showCashier(false);
  epoch.current++;
  setState('checking');
  identity()?.disableAutoSelect();
  try{
   const result=await client.auth.signOut({scope:'local'});
   setState(result.error?'error':'login');
  }catch{setState('error');}
 },[client]);
 const verify=useCallback(async()=>{
  const attempt=++epoch.current;
  try{
   const t=await token();
   if(attempt!==epoch.current)return;
   if(!t){setState('login');return;}
   const r=await fetch('/api/candidate/session',{headers:{Authorization:'Bearer '+t},cache:'no-store',credentials:'omit'});
   const a=await r.json();
   if(attempt!==epoch.current)return;
   if(!r.ok||a.ok!==true||a.authenticationMethod!=='google_session'||a.role!=='OWNER'||a.aal!=='aal1'||a.expressEnabled!==true){
    // The ordinary endpoint rejects AAL2. Only the bound admin endpoint can accept it.
    if(r.status===403&&client.auth.mfa){
     const assurance=await client.auth.mfa.getAuthenticatorAssuranceLevel(t);
     if(attempt!==epoch.current)return;
     if(assurance.data?.currentLevel==='aal2'){
      const grant=await adminRequest(token,'session').catch(()=>null);
      if(attempt!==epoch.current)return;
      if(grant?.role==='OWNER'&&grant.aal==='aal2'){setState('admin');return}
     }
    }
    await logout();return;
   }
   enableCash(a.cashRelease===true);
   enableTools(a.ownerTools===true);
   setState('dashboard');
  }catch{if(attempt===epoch.current)setState('error');}
 },[token,logout]);
 useEffect(()=>{
  void verify();
  const {data:{subscription}}=client.auth.onAuthStateChange((event:string)=>{
   if(event==='SIGNED_OUT'){epoch.current++;setState('login');}
   if(event==='TOKEN_REFRESHED')queueMicrotask(()=>void verify());
  });
  return ()=>{epoch.current++;subscription.unsubscribe();};
 },[client,verify]);
 useEffect(()=>{
  if(state!=='dashboard'&&state!=='admin')return;
  const refresh=()=>void verify();
  const timer=setInterval(refresh,60000);
  window.addEventListener('pageshow',refresh);
  window.addEventListener('focus',refresh);
  return ()=>{clearInterval(timer);window.removeEventListener('pageshow',refresh);window.removeEventListener('focus',refresh);};
 },[state,verify]);
 useEffect(()=>{
  if(state!=='login')return;
  let active=true,submitted=false;
  const fail=(code:string)=>{if(active){setReason(code);setState('error');}};
  const timeout=window.setTimeout(()=>fail('GIS_TIMEOUT'),20000);
  const gis=document.createElement('script');
  const start=async()=>{
   try{
    const broker=createGoogleOwnerBrowser({client});
    const {nonce}=await broker.prepare();
    if(!active||!target.current)return;
    const api=identity();
    if(!api)throw Error();
    api.initialize({client_id:clientId,nonce,auto_select:false,callback:async result=>{
     if(!active||submitted)return;
     submitted=true;
     try{await broker.acceptCredential(result?.credential);if(active)await verify();}
     catch(error){fail(googleReason(error,'CALLBACK_INVALID'));}
    }});
    target.current.replaceChildren();
    api.renderButton(target.current,{type:'standard',text:'continue_with',theme:'outline',size:'large'});
    window.clearTimeout(timeout);
   }catch(error){fail(googleReason(error,'GIS_INIT'));}
  };
  if(identity())void start();
  else{
   gis.src='https://accounts.google.com/gsi/client';
   gis.onload=()=>void start();
   gis.onerror=()=>fail('GIS_LOAD');
   document.head.append(gis);
  }
  return ()=>{active=false;window.clearTimeout(timeout);gis.remove();};
 },[state,client,clientId,verify]);
 const mobile=new URLSearchParams(location.search).get('android');
 if(state==='dashboard'&&mobile&&(mobile==='revoke'||/^[a-f0-9]{64}$/.test(mobile)))return <PairPhone challenge={mobile} token={token}/>;
 if(state==='admin')return <OwnerAdmin token={token} logout={logout}/>;
 if(state==='dashboard'&&cashEnabled&&cashier)return <OpeningRegister key="cash" cashOnly token={token} logout={logout} back={()=>showCashier(false)}/>;
 if(state==='dashboard')return <OpeningRegister key="dashboard" register={cashEnabled?()=>showCashier(true):undefined} googleDashboard workspace token={token} logout={logout} ownerTools={ownerTools}/>;
 return <main className="auth"><h1>Paanagam POS</h1><p>Valayapatty · Owner dashboard</p>
  {state==='login'&&<div ref={target} aria-label="Continue with Google"/>}
  {state==='checking'&&<p role="status">Checking access…</p>}
  {state==='error'&&<><p role="alert">Google sign-in could not finish ({reason}). {reason==='COOKIE_MISSING'?'Allow cookies for this site and retry.':reason==='RATE_LIMIT'?'Wait one minute before retrying.':'Retry with an approved owner account.'}</p><button onClick={logout}>Retry</button></>}
 </main>;
}
registerPwa('/supabase-candidate.html');
const root=createRoot(document.getElementById('root')!);
void(async()=>{
 try{
  const response=await fetch('/api/candidate/config',{cache:'no-store',credentials:'omit'});
  const cfg=await response.json();
  if(!response.ok)throw Error('Configuration unavailable');
    if(cfg.ownerPreview===true) showOwnerPreview(!cfg.googleOwnerClientId);
  if(cfg.googleOwnerClientId){
   if(cfg.ownerPreview!==true||("paanagamTerminal" in window))throw Error();
   // A saved MFA login must never select persistent storage for Google-only access.
   let client:Client;
   try{
    sessionStorage.setItem('pos-storage-check','1');
    sessionStorage.removeItem('pos-storage-check');
    client=createCandidateBrowserClient(cfg.publishableKey,sessionStorage,true);
   }catch{
    root.render(<main className="auth"><p role="alert">Allow session storage for this site and reload (SESSION_STORAGE).</p></main>);
    return;
   }
   root.render(<GoogleOwner client={client} clientId={cfg.googleOwnerClientId}/>);
   return;
  }
  const storage=privateBrowserStorage(cfg.ownerPreview===true);
  const client=createCandidateBrowserClient(cfg.publishableKey,storage);
  root.render(<CandidateAuth ownerPreview={cfg.ownerPreview===true} client={client} googlePreview={cfg.googleLoginPreview===true} remembered={storage!==sessionStorage}/>);
 }catch{root.render(<main className="auth"><h1>Paanagam POS</h1><p>Candidate authentication service is unavailable.</p></main>);}
})();
