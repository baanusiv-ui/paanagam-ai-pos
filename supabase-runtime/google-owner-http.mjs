// Owner challenge and exchange. Mount only after broker readiness.
// No proxy-derived origin, caller-supplied session, or token in a URL.
import {createHash,randomBytes} from 'node:crypto';
import {AI_STUDIO_PREVIEW_ORIGINS} from './cors.mjs';
const cookieName='__Host-pos-google-owner';
const previewCookieName='__Host-pos-google-owner-preview';
const hex=/^[a-f0-9]{64}$/;
const jwt=/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const no=(code='REQUEST_INVALID')=>({ok:false,code});
export const ownerOrigins=Object.freeze([
 'https://paanagam-pos-supabase-candidate.onrender.com',
 'https://pos.96degree.co.in'
]);
export const previewOwnerOrigins=AI_STUDIO_PREVIEW_ORIGINS;
// A copied cookie cannot transfer a reservation between approved sites.
const boundSecret=(origin,secret)=>createHash('sha256').update(origin+'\n'+secret).digest('hex');
function browserCookie(raw,name=cookieName){
 if(typeof raw!=='string'||raw.length>8192)return null;
 const matches=raw.split(';').map(s=>s.trim()).filter(s=>s.startsWith(name+'='));
 if(matches.length!==1)return null;
 const v=matches[0].slice(name.length+1);
 return hex.test(v)?v:null;
}
const cookie=(secret,age)=>`${cookieName}=${secret}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${age}`;
const previewCookie=(secret,age)=>`${previewCookieName}=${secret}; Path=/; Secure; HttpOnly; SameSite=None; Partitioned; Max-Age=${age}`;
// All collaborators are trusted server functions, not browser-provided evidence.
export function createGoogleOwnerHttp({mode='required',origin,previewAuthEnabled=false,createChallenge,publicChallenge,store,exchange,now=()=>Math.floor(Date.now()/1000),maxPerMinute=30}={}){
 if(!['required','google_only'].includes(mode))throw Error('Invalid owner authentication mode');
 if(!ownerOrigins.includes(origin))throw Error('Exact HTTPS origin required');
 if(![createChallenge,publicChallenge,store?.issue,store?.budget,exchange,now].every(f=>typeof f==='function')||!Number.isInteger(maxPerMinute)||maxPerMinute<1||maxPerMinute>300)throw Error('Trusted owner HTTP dependencies required');
 let windowStart=0,used=0; // bounded per-instance safety cap; shared database budget below
 function budget(){const t=now();if(t-windowStart>=60||t<windowStart){windowStart=t;used=0;}return ++used<=maxPerMinute;}
 return async function handle({operation,method,headers={},body}={}){
  const base={'Cache-Control':'no-store','Pragma':'no-cache','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'};
  const reply=(status,data=no(),extra={})=>({status,headers:{...base,...extra},body:data});
  if(mode!=='google_only')return reply(404);
  const reqOrigin=headers.origin;
  const isProdOrigin=ownerOrigins.includes(reqOrigin);
  const isPreviewOrigin=previewAuthEnabled===true&&previewOwnerOrigins.includes(reqOrigin);
  if(!isProdOrigin&&!isPreviewOrigin)return reply(403,no('ORIGIN_DENIED'));
  const fetchSite=headers['sec-fetch-site'];
  if(isProdOrigin&&fetchSite!=='same-origin')return reply(403,no('SITE_DENIED'));
  if(isPreviewOrigin&&!['same-origin','cross-site'].includes(fetchSite))return reply(403,no('SITE_DENIED'));
  if(method!=='POST'||(typeof headers['content-type']!=='string'||headers['content-type'].split(';')[0].trim().toLowerCase()!=='application/json'))return reply(403);
  if(!body||typeof body!=='object'||Array.isArray(body))return reply(400);
  if(!['challenge','exchange'].includes(operation))return reply(404);
  const keys=Object.keys(body);
  if(operation==='challenge'&&keys.length!==0)return reply(400);
  if(operation==='exchange'&&(keys.length!==2||!Object.hasOwn(body,'id')||!Object.hasOwn(body,'credential')||typeof body.id!=='string'||!hex.test(body.id??'')||typeof body.credential!=='string'||body.credential.length>16384||!jwt.test(body.credential)))return reply(400);
  if(!budget())return reply(429,no('RATE_LIMIT'),{'Retry-After':'60'});
  const activeCookieName=isPreviewOrigin?previewCookieName:cookieName;
  const formatCookie=isPreviewOrigin?previewCookie:cookie;
  try{
   if(!await store.budget(operation))return reply(429,no('RATE_LIMIT'),{'Retry-After':'60'});
   if(operation==='challenge'){
    const secret=randomBytes(32).toString('hex');
    const c=createChallenge('pos',boundSecret(reqOrigin,secret),now());
    await store.issue(c);
    const p=publicChallenge(c);
    // Explicit projection; raw nonce, reservation and browser secret never enter JSON.
    if(!hex.test(p.id??'')||!hex.test(p.nonce??'')||!Number.isSafeInteger(p.expiresAt))return reply(503);
    return reply(200,{ok:true,id:p.id,nonce:p.nonce,issuedAt:c.issuedAt,expiresAt:p.expiresAt,...(isPreviewOrigin?{previewReadOnly:true}:{})},{'Set-Cookie':formatCookie(secret,300)});
   }
   const secret=browserCookie(headers.cookie,activeCookieName);
   if(!secret)return reply(403,no('COOKIE_MISSING'));
   const result=await exchange({id:body.id,browserSecret:boundSecret(reqOrigin,secret),credential:body.credential});
   const clear={'Set-Cookie':formatCookie('',0)};
   if(result?.ok!==true||typeof result.accessToken!=='string'||!jwt.test(result.accessToken)||typeof result.refreshToken!=='string'||!result.refreshToken||result.refreshToken.length>8192)return reply(403,no('EXCHANGE_DENIED'),clear);
   return reply(200,{ok:true,accessToken:result.accessToken,refreshToken:result.refreshToken,...(isPreviewOrigin?{previewReadOnly:true}:{})},clear);
  }catch{return reply(503,no('BROKER_UNAVAILABLE'),operation==='exchange'?{'Set-Cookie':formatCookie('',0)}:{});}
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

export function candidateCsp(googleOnly){
 const gis=googleOnly?' https://accounts.google.com':'';
 return `default-src 'self'; script-src 'self'${gis}; style-src 'self'${gis} 'unsafe-inline'; img-src 'self' data:; frame-src 'self'${gis}; connect-src 'self'${gis} https://dmazzhiyljwxwthkzsuv.supabase.co; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
}
