import React,{useCallback,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createCandidateBrowserClient} from '../supabase-runtime/browser.mjs';
import {PosUserManagementCandidate} from './components/PosUserManagementCandidate';
import './supabase-candidate.css';
type Client=ReturnType<typeof createCandidateBrowserClient>;
type Access={ok:boolean;role?:string;aal?:string};
const callback=()=>location.origin+'/supabase-candidate.html';
const verifiedError='Authentication or verification failed. Check your credentials or contact the administrator.';
function CandidateAuth({client}:{client:Client}){
 const [signed,setSigned]=useState(false),[revision,setRevision]=useState(0),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[newPassword,setNewPassword]=useState(''),[message,setMessage]=useState('Checking session…'),[busy,setBusy]=useState(false),[access,setAccess]=useState<Access|null>(null),[factor,setFactor]=useState(''),[qr,setQr]=useState(''),[code,setCode]=useState(''),[inviteRecovery,setInviteRecovery]=useState(false);
 const token=useCallback(async()=>{const r=await client.auth.getSession();return r.error?null:r.data.session?.access_token??null;},[client]);
 useEffect(()=>{
  let active=true;
  const {data:{subscription}}=client.auth.onAuthStateChange((_event,session)=>{if(active){setSigned(Boolean(session));setRevision(x=>x+1);}});
  void(async()=>{
   try{
    const params=new URL(location.href).searchParams;
    const authorizationCode=params.get('code'),hash=params.get('token_hash'),type=params.get('type');
    if(authorizationCode||hash||params.has('error')){
     history.replaceState({},'',callback());
     if(authorizationCode&&!hash){const r=await client.auth.exchangeCodeForSession(authorizationCode);if(r.error)throw r.error;}
     else if(hash&&type==='invite'&&!authorizationCode){const r=await client.auth.verifyOtp({token_hash:hash,type:'invite'});if(r.error)throw r.error;if(active)setInviteRecovery(true);}
     else throw Error('Invalid callback');
    }
    const r=await client.auth.getSession();if(r.error)throw r.error;if(active){setSigned(Boolean(r.data.session));setMessage('');}
   }catch{if(active)setMessage(verifiedError);}
  })();
  return()=>{active=false;subscription.unsubscribe();};
 },[client]);
 useEffect(()=>{
  let alive=true;setAccess(null);if(!signed)return;
  void(async()=>{
   try{
    const t=await token();if(!t)return;
    const r=await fetch('/api/candidate/session',{cache:'no-store',credentials:'omit',headers:{Authorization:'Bearer '+t}});
    const v=await r.json() as Access;
    if(alive)setAccess(r.ok&&v.ok?v:{ok:false});
   }catch{if(alive)setAccess({ok:false});}
  })();
  return()=>{alive=false;};
 },[signed,revision,token]);
 const action=async(fn:()=>Promise<void>)=>{if(busy)return;setBusy(true);setMessage('');try{await fn();}catch{setMessage(verifiedError);}finally{setBusy(false);}};
 const login=(e:React.FormEvent)=>{e.preventDefault();void action(async()=>{const r=await client.auth.signInWithPassword({email:email.trim(),password});setPassword('');if(r.error)throw r.error;});};
 const google=()=>void action(async()=>{const r=await client.auth.signInWithOAuth({provider:'google',options:{redirectTo:callback()}});if(r.error)throw r.error;});
 const beginMfa=()=>void action(async()=>{
  const r=await client.auth.mfa.listFactors();if(r.error)throw r.error;
  const verified=r.data.totp.find(f=>f.status==='verified');
  if(verified){setFactor(verified.id);setQr('');return;}
  const enrolled=await client.auth.mfa.enroll({factorType:'totp',friendlyName:'Paanagam POS'});
  if(enrolled.error||!enrolled.data)throw enrolled.error??Error('Enrollment failed');
  setFactor(enrolled.data.id);setQr(enrolled.data.totp.qr_code);
 });
 const verifyMfa=(e:React.FormEvent)=>{e.preventDefault();void action(async()=>{
  if(!factor||!/^\d{6}$/.test(code))throw Error('Invalid code');
  const r=await client.auth.mfa.challengeAndVerify({factorId:factor,code});setCode('');if(r.error)throw r.error;
  setQr('');setFactor('');setRevision(x=>x+1);
 });};
 const signout=()=>void action(async()=>{const r=await client.auth.signOut({scope:'local'});if(r.error)throw r.error;setSigned(false);setAccess(null);setQr('');setFactor('');setInviteRecovery(false);});
 return <main>
 <h1>Paanagam POS</h1><p className="notice">Isolated Supabase candidate. No live billing or business data changes.</p>
 {!signed?<><form onSubmit={login}><label>Email<input required autoComplete="username" type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input required autoComplete="current-password" type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button disabled={busy}>Sign in</button></form><button disabled={busy} onClick={google}>Sign in with Google</button><p>Invitation only. Contact your administrator to obtain an account.</p></>:
 <><button disabled={busy} onClick={signout}>Sign out</button>
 {inviteRecovery&&<form onSubmit={e=>{e.preventDefault();void action(async()=>{const r=await client.auth.updateUser({password:newPassword});setNewPassword('');if(r.error)throw r.error;setInviteRecovery(false);setMessage('Password set. Await POS/PBOS administrator approval.');});}}><label>Choose a password<input required minLength={12} type="password" autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)}/></label><button disabled={busy}>Save password</button></form>}
 <button disabled={busy} onClick={beginMfa}>Set up or verify authenticator MFA</button>
 {factor&&<form onSubmit={verifyMfa}>{qr&&<img alt="Scan this QR with your authenticator app" src={qr}/>}<label>Six-digit authenticator code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label><button disabled={busy}>Verify MFA</button></form>}
 {access?.ok?<p>Verified POS membership: {access.role} · {access.aal}</p>:<p>Access pending: verify MFA and obtain administrator approval for this application.</p>}
 {access?.ok&&access.aal==='aal2'&&['OWNER','SUPER_ADMIN','ADMIN'].includes(access.role??'')&&<PosUserManagementCandidate getAccessToken={token}/>}
 {access?.ok&&<p>Billing and other business modules remain disabled in this candidate.</p>}
 </>}
 <p role="status">{message}</p>
 </main>;
}
const root=createRoot(document.getElementById('root')!);
void(async()=>{
 try{
  const response=await fetch('/api/candidate/config',{cache:'no-store',credentials:'omit'});
  const cfg=await response.json();
  if(!response.ok)throw Error('Configuration unavailable');
  const client=createCandidateBrowserClient(cfg.publishableKey,sessionStorage);
  root.render(<CandidateAuth client={client}/>);
 }catch{root.render(<main><h1>Paanagam POS</h1><p>Candidate authentication service is unavailable.</p></main>);}
})();
