import {OpeningRegister} from './plugins/express-cashier/OpeningRegister';
import React,{useCallback,useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {createCandidateBrowserClient} from '../supabase-runtime/browser.mjs';
import './supabase-candidate.css';
type Client=ReturnType<typeof createCandidateBrowserClient>;
type Access={expressEnabled?:boolean;ok:boolean;role?:string;aal?:string};
const verifiedError='Authentication or verification failed. Check your credentials or contact the administrator.';
function CandidateAuth({client}:{client:Client}){
 const [signed,setSigned]=useState(false),[revision,setRevision]=useState(0),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[message,setMessage]=useState('Checking session…'),[busy,setBusy]=useState(false),[access,setAccess]=useState<Access|null>(null),[factor,setFactor]=useState(''),[code,setCode]=useState('');
 const token=useCallback(async()=>{const r=await client.auth.getSession();return r.error?null:r.data.session?.access_token??null;},[client]);
 useEffect(()=>{
  let active=true;
  const {data:{subscription}}=client.auth.onAuthStateChange((event:string,session:unknown)=>{if(active){if(event==='SIGNED_OUT'||!session){setAccess(null);setCode('');setFactor('');setSigned(false);}else{setSigned(true);if(event==='SIGNED_IN'||event==='MFA_CHALLENGE_VERIFIED')setRevision(x=>x+1);}}});
  void(async()=>{
   try{
    if(location.search||location.hash)history.replaceState({},'',location.pathname);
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
 const beginMfa=()=>void action(async()=>{
  const r=await client.auth.mfa.listFactors();if(r.error)throw r.error;
  const verified=r.data.totp.find((f:{status:string;id:string})=>f.status==='verified');
  if(!verified)throw Error('Existing authenticator required');
  setFactor(verified.id);
 });
 const verifyMfa=(e:React.FormEvent)=>{e.preventDefault();void action(async()=>{
  if(!factor||!/^\d{6}$/.test(code))throw Error('Invalid code');
  const r=await client.auth.mfa.challengeAndVerify({factorId:factor,code});setCode('');if(r.error)throw r.error;
  const aal2Token=r.data?.access_token??(await token());
  if(!aal2Token)throw Error('Session unavailable');
  const res=await fetch('/api/candidate/session',{cache:'no-store',credentials:'omit',headers:{Authorization:'Bearer '+aal2Token}});
  const v=await res.json() as Access;
  if(!res.ok||!v.ok)throw Error('Authorization failed');
  setFactor('');setAccess(v);
 });};
 const signout=()=>void action(async()=>{setAccess(null);setCode('');setFactor('');const r=await client.auth.signOut({scope:'local'});if(r.error)throw r.error;setSigned(false);setAccess(null);setFactor('');});
 if(access?.ok&&access.expressEnabled)return <OpeningRegister token={token} logout={signout}/>;
 return <main className="auth">
 <h1>Paanagam POS</h1><p className="notice">Isolated Supabase candidate. No live billing or business data changes.</p>
 {!signed?<><form onSubmit={login}><label>Email<input required autoComplete="username" type="email" value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Password<input required autoComplete="current-password" type="password" value={password} onChange={e=>setPassword(e.target.value)}/></label><button disabled={busy}>Sign in</button></form><p>Owner-only opening mode. Email/password and authenticator required.</p></>:
 <><button disabled={busy} onClick={signout}>Sign out</button>
 <button disabled={busy} onClick={beginMfa}>Verify existing authenticator</button>
 {factor&&<form onSubmit={verifyMfa}><label>Six-digit authenticator code<input required inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e=>setCode(e.target.value)}/></label><button disabled={busy}>Verify MFA</button></form>}
 {access?.ok?<p>Verified POS membership: {access.role} · {access.aal}</p>:<p>Verify your authenticator to continue. Only the approved owner can sign in.</p>}
 {access?.ok&&<p>Owner-only opening mode. Staff management is deferred.</p>}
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
 }catch{root.render(<main className="auth"><h1>Paanagam POS</h1><p>Candidate authentication service is unavailable.</p></main>);}
})();
