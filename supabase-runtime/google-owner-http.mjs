// Owner challenge and exchange. Mount only after broker readiness.
// No proxy-derived origin, caller-supplied session, or token in a URL.
import {randomBytes} from 'node:crypto';
const cookieName='__Host-pos-google-owner';
const hex=/^[a-f0-9]{64}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const no=()=>({ok:false});
function browserCookie(raw){
 if(typeof raw!=='string'||raw.length>8192)return null;
 const matches=raw.split(';').map(s=>s.trim()).filter(s=>s.startsWith(cookieName+'='));
 if(matches.length!==1)return null;
 const v=matches[0].slice(cookieName.length+1);
 return hex.test(v)?v:null;
}
const cookie=(secret,age)=>`${cookieName}=${secret}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
// All collaborators are trusted server functions, not browser-provided evidence.
export function createGoogleOwnerHttp({mode='required',origin,createChallenge,publicChallenge,store,exchange,now=()=>Math.floor(Date.now()/1000),maxPerMinute=30}={}){
 if(!['required','google_only'].includes(mode))throw Error('Invalid owner authentication mode');
 const parsed=new URL(origin);
 if(parsed.origin!==origin||parsed.protocol!=='https:')throw Error('Exact HTTPS origin required');
 if(![createChallenge,publicChallenge,store?.issue,store?.budget,exchange,now].every(f=>typeof f==='function')||!Number.isInteger(maxPerMinute)||maxPerMinute<1||maxPerMinute>300)throw Error('Trusted owner HTTP dependencies required');
 let windowStart=0,used=0; // bounded per-instance safety cap; shared database budget below
 function budget(){const t=now();if(t-windowStart>=60||t<windowStart){windowStart=t;used=0;}return ++used<=maxPerMinute;}
 return async function handle({operation,method,headers={},body}={}){
  const base={'Cache-Control':'no-store','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
  const reply=(status,data=no(),extra={})=>({status,headers:{...base,...extra},body:data});
  if(mode!=='google_only')return reply(404);
  if(method!=='POST'||headers.origin!==origin||headers['sec-fetch-site']!=='same-origin'||(typeof headers['content-type']!=='string'||headers['content-type'].split(';')[0].trim().toLowerCase()!=='application/json'))return reply(403);
  if(!body||typeof body!=='object'||Array.isArray(body))return reply(400);
  if(!['challenge','exchange'].includes(operation))return reply(404);
  const keys=Object.keys(body);
  if(operation==='challenge'&&keys.length!==0)return reply(400);
  if(operation==='exchange'&&(keys.length!==2||!Object.hasOwn(body,'id')||!Object.hasOwn(body,'credential')||typeof body.id!=='string'||!hex.test(body.id??'')||typeof body.credential!=='string'||body.credential.length>16384||!jwt.test(body.credential)))return reply(400);
  if(!budget())return reply(429,no(),{'Retry-After':'60'});
  try{
   if(!await store.budget(operation))return reply(429,no(),{'Retry-After':'60'});
   if(operation==='challenge'){
    const secret=randomBytes(32).toString('hex');
    const c=createChallenge('pos',secret,now());
    await store.issue(c);
    const p=publicChallenge(c);
    // Explicit projection; raw nonce, reservation and browser secret never enter JSON.
    if(!hex.test(p.id??'')||!hex.test(p.nonce??'')||!Number.isSafeInteger(p.expiresAt))return reply(503);
    return reply(200,{ok:true,id:p.id,nonce:p.nonce,expiresAt:p.expiresAt},{'Set-Cookie':cookie(secret,300)});
   }
   const secret=browserCookie(headers.cookie);
   if(!secret)return reply(403);
   const result=await exchange({id:body.id,browserSecret:secret,credential:body.credential});
   const clear={'Set-Cookie':cookie('',0)};
   if(result?.ok!==true||typeof result.accessToken!=='string'||!jwt.test(result.accessToken)||typeof result.refreshToken!=='string'||!result.refreshToken||result.refreshToken.length>8192)return reply(403,no(),clear);
   return reply(200,{ok:true,accessToken:result.accessToken,refreshToken:result.refreshToken},clear);
  }catch{return reply(503,no(),operation==='exchange'?{'Set-Cookie':cookie('',0)}:{});}
 };
}
// Express adapter. Limit parser BEFORE route handling, disable any request/response body logging.
export function mountGoogleOwnerHttp(app,express,handle){
 const parser=express.json({limit:'20kb',strict:true,inflate:false});
 for(const operation of ['challenge','exchange']){
  app.post('/api/candidate/google-owner/'+operation,(req,res,next)=>parser(req,res,error=>error?res.status(400).json(no()):next()),async(req,res)=>{
   const r=await handle({operation,method:req.method,headers:req.headers,body:req.body});
   res.set(r.headers).status(r.status).json(r.body);
  });
 }
}
