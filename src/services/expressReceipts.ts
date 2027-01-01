import {commercialOpeningAt} from './zeroOpening';
import {committedTamilReceiptFields,isExactApprovedTamilTemplate,POS_TAMIL_RECEIPT_TEMPLATE} from './posTamilReceiptTemplate';

type Pool={connect():Promise<{query(sql:string,args?:unknown[]):Promise<{rows:any[]}>;release():void}>};
const branch='branch_valayapatty',root='posInventory/'+branch+'/';
const phone='1538899789298059',account='1153607770460877';
const table='pos.checkout_candidate_documents';
const scope="organization_id='paanagam' and outlet_id='branch_valayapatty'";


type Route='META_CLOUD_API'|'COMPOSIO';
type GraphResult={status:number;ok:boolean;data:any};
type GraphCall=(path:string,body?:object)=>Promise<GraphResult>;
type Preflight='READY'|'UNAPPROVED'|'WRONG_SENDER'|'UNAVAILABLE';
type SendResult={state:'ACCEPTED'|'REJECTED'|'REVIEW';providerId?:string;authRejected?:boolean};

export function directCall(token:string,version:string,request:typeof fetch):GraphCall{
 return async(path,body)=>{
  const response=await request('https://graph.facebook.com/'+version+'/'+path,{
   method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   redirect:'error',signal:AbortSignal.timeout(8000),body:body?JSON.stringify(body):undefined});
  return {status:response.status,ok:response.ok,data:await response.json()};
 };
}
function fallbackCall(env:NodeJS.ProcessEnv,version:string,request:typeof fetch):GraphCall|null{

 const key=env.POS_COMPOSIO_API_KEY?.trim(),accountId=env.POS_COMPOSIO_CONNECTED_ACCOUNT_ID?.trim(),userId=env.POS_COMPOSIO_USER_ID?.trim();
 if(!key||!accountId||!userId||!/^ca_[A-Za-z0-9_-]+$/.test(accountId))return null;
 return async(path,body)=>{
  const response=await request('https://backend.composio.dev/api/v3.1/tools/execute/proxy',{
   method:'POST',headers:{'x-api-key':key,'Content-Type':'application/json'},
   redirect:'error',signal:AbortSignal.timeout(10000),
   body:JSON.stringify({connected_account_id:accountId,user_id:userId,endpoint:'https://graph.facebook.com/'+version+'/'+path,method:body?'POST':'GET',body:body??null})});
  const result=await response.json();
  if(!response.ok||!Number.isInteger(result?.status)||result.status<100||result.status>599||!result.data||typeof result.data!=='object')throw Error('Composio proxy result unavailable');
  return {status:result.status,ok:result.status>=200&&result.status<300,data:result.data};
 };
}
function authRejected(r:GraphResult):boolean{
 return !r.ok&&(r.status===400||r.status===401)&&r.data?.error?.code===190&&!r.data?.messages;
}
const templatePath=account+'/message_templates?fields=id,name,language,category,status,components&name='+POS_TAMIL_RECEIPT_TEMPLATE;
const matchesSender=(result:GraphResult)=>Array.isArray(result.data?.data)&&result.data.data.some((p:any)=>
 p?.id===phone&&typeof p.display_phone_number==='string'&&p.display_phone_number.replace(/\D/g,'')==='919488713616');
const approvedTemplate=(result:GraphResult)=>Array.isArray(result.data?.data)&&result.data.data.some(isExactApprovedTamilTemplate);
async function preflight(call:GraphCall):Promise<Preflight>{
 try{
  const approval=await call(templatePath);
  if(!approval.ok)return authRejected(approval)||approval.status>=500?'UNAVAILABLE':'UNAPPROVED';
  if(!approvedTemplate(approval))return 'UNAPPROVED';
  const sender=await call(account+'/phone_numbers?fields=id,display_phone_number');
  if(!sender.ok)return authRejected(sender)||sender.status>=500?'UNAVAILABLE':'WRONG_SENDER';
  if(!matchesSender(sender))return 'WRONG_SENDER';
  return 'READY';
 }catch{return 'UNAVAILABLE';}
}
// Provisioning can check both credentials even when all delivery switches are off.
// This path has no database access, recipient, message body or dispatch capability.
export async function receiptReadiness(env:NodeJS.ProcessEnv,request:typeof fetch=fetch){
 const version=(env.POS_META_GRAPH_VERSION||env.META_GRAPH_API_VERSION)?.trim();
 const token=(env.POS_META_ACCESS_TOKEN||env.WHATSAPP_ACCESS_TOKEN)?.trim();
 const configured=env.POS_META_PHONE_ID===phone && env.POS_META_WABA_ID===account;
 const settings={
  sender:configured?'MATCH':'MISSING_OR_MISMATCH',
  graphVersion:!!version&&/^v[1-9][0-9]\.0$/.test(version),
  webhook:!!env.POS_META_APP_SECRET?.trim()&&!!env.POS_META_VERIFY_TOKEN?.trim(),
  relayKey:/^[a-f0-9]{64}$/i.test(env.POS_WHATSAPP_RELAY_KEY_HEX??''),
  fallbackEnabled:env.POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED==='1',
  directToken:!!token,
  fallbackCredentials:!!fallbackCall(env,'v1.0',request),
 };
 if(!configured||!settings.graphVersion||!version)return {...settings,direct:'NOT_CHECKED',fallback:'NOT_CHECKED'};
 const inspect=async(call:GraphCall|null)=>{
  if(!call)return 'MISSING';
  try{
   const sender=await call(account+'/phone_numbers?fields=id,display_phone_number');
   if(!sender.ok)return authRejected(sender)?'AUTH_REJECTED':'SENDER_UNAVAILABLE';
   if(!matchesSender(sender))return 'WRONG_SENDER';
   const approval=await call(templatePath);
   if(!approval.ok)return authRejected(approval)?'AUTH_REJECTED':'TEMPLATE_UNAVAILABLE';
   return approvedTemplate(approval)?'READY':'UNAPPROVED';
  }catch{return 'UNAVAILABLE';}
 };
 const direct=await inspect(token?directCall(token,version,request):null);
 const fallback=await inspect(fallbackCall(env,version,request));
 return {...settings,direct,fallback};
}

export async function sendReceipt(call:GraphCall,payload:object):Promise<SendResult>{
 try{
  const r=await call(phone+'/messages',payload),mid=r.data?.messages?.[0]?.id;
  // A returned WAMID is an acceptance, including messages held for quality.
  if(r.ok&&typeof mid==='string'&&/^wamid\.[^\s]{1,506}$/.test(mid))return {state:'ACCEPTED',providerId:mid};
  if(!r.ok&&r.status>=400&&r.status<500&&r.status!==408&&typeof r.data?.error?.code==='number'&&!r.data?.messages)
   return {state:'REJECTED',authRejected:authRejected(r)};
 }catch{/* A timeout, malformed response or proxy error cannot prove non-acceptance. */}
 return {state:'REVIEW'};
}

// Claim commits before the external POST. Never replay a claim after a crash or uncertain response.
export async function dispatchNextReceipt(pool:Pool,env:NodeJS.ProcessEnv,request=fetch){
 const token=(env.POS_META_ACCESS_TOKEN||env.WHATSAPP_ACCESS_TOKEN)?.trim(),version=(env.POS_META_GRAPH_VERSION||env.META_GRAPH_API_VERSION)?.trim();
 const commercial=env.POS_WEB_COMMERCIAL_APPROVED==='1'||(env.POS_DESKTOP_COMMERCIAL_APPROVED==='1'&&env.POS_DESKTOP_SINGLE_WRITER==='1');
 const statusIngress=!!env.POS_META_APP_SECRET?.trim()&&!!env.POS_META_VERIFY_TOKEN?.trim()||/^[a-f0-9]{64}$/i.test(env.POS_WHATSAPP_RELAY_KEY_HEX??'');
 if(env.POS_META_RECEIPTS_ENABLED!=='1'||!commercial||!statusIngress||!version||!/^v[1-9][0-9]\.0$/.test(version)
  ||env.POS_META_PHONE_ID!==phone||env.POS_META_WABA_ID!==account)return 'DISABLED';
 const fallback=env.POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED==='1'?fallbackCall(env,version,request):null;
 const direct=token?.trim()?directCall(token,version,request):null;
 if(!direct)return 'DISABLED';
 const db=await pool.connect();
 try{
  const record=async(path:string,id:string,state:string,providerId?:string,transport?:Route)=>{
   await db.query("insert into "+table+" (organization_id,outlet_id,collection_path,document_id,body) values ('paanagam',$1,$2,$3,$4)",
    [branch,root+path,id,{id,state,providerId,transport,at:new Date().toISOString()}]);
  };
  const pending=await db.query("select q.document_id from "+table+" q where "+scope+
   " and q.collection_path=$1 and q.body->>'status'='QUEUED' and q.body->>'channel'='POS_META' and q.body->>'saleId'=q.document_id"+
   " and exists (select 1 from "+table+" s where s.organization_id=q.organization_id and s.outlet_id=q.outlet_id and s.collection_path=$3 and s.document_id=q.document_id and (s.body->>'createdAt')::timestamptz >= $4::timestamptz)"+
   " and not exists (select 1 from "+table+" c where c.collection_path=$2 and c.document_id=q.document_id and c.organization_id=q.organization_id and c.outlet_id=q.outlet_id) order by q.document_id limit 1",
   [root+'receiptOutbox',root+'receiptClaims',root+'sales',commercialOpeningAt]);
  const id=pending.rows[0]?.document_id;
  if(!id)return 'EMPTY';
  let call=direct,transport:Route='META_CLOUD_API';
  let readiness:Preflight=direct?await preflight(direct):'UNAVAILABLE';
  // The fallback may be selected before any send, but not for a wrong sender,
  // unapproved template, provider policy rejection, or rate limit.
  if(readiness==='UNAVAILABLE'&&fallback){
   call=fallback;transport='COMPOSIO';readiness=await preflight(fallback);
  }
  if(readiness!=='READY'||!call)return readiness;
  try{await record('receiptClaims',id,'CLAIMED');}
  catch(e:any){if(e.code==='23505')return 'CLAIMED';throw e;}
  const rows=(await db.query("select collection_path,body from "+table+" where "+scope+" and document_id=$1 and collection_path in ($2,$3)",[id,root+'sales',root+'checkoutCommands'])).rows;
  const read=(path:string)=>rows.find(r=>r.collection_path===root+path)?.body;
  const sale=read('sales');
  const digits=String(sale?.customerPhone??'').replace(/[\s()+-]/g,'');
  const recipient='+91'+digits.slice(-10);
  const fields=committedTamilReceiptFields(sale,read('checkoutCommands'),branch,id,recipient);
  if(!fields){await record('receiptResults',id,'SUPPRESSED');return 'SUPPRESSED';}
  const payload={messaging_product:'whatsapp',to:recipient.slice(1),type:'template',
   template:{name:POS_TAMIL_RECEIPT_TEMPLATE,language:{code:'ta'},components:[{type:'body',parameters:fields.map(text=>({type:'text',text}))}]}};
  let result=await sendReceipt(call,payload);
  // Only Meta's explicit invalid-token rejection is eligible after a primary POST.
  // Never try a second provider after an acceptance, hold, policy failure, or ambiguous outcome.
  if(transport==='META_CLOUD_API'&&result.authRejected&&fallback&&await preflight(fallback)==='READY'){
   transport='COMPOSIO';result=await sendReceipt(fallback,payload);
  }
  try{await record('receiptResults',id,result.state,result.providerId,transport);}
  catch{return result.state+'_RECORDING_PENDING';} // Immutable claim remains; never replay the provider POST.
  return result.state;
 }finally{db.release();}
}

const AUTHORIZED_DEMO_RECIPIENT='+917871797171';
const DEMO_DOC_ID='DEMO-001';

// Single-use owner-triggered diagnostic send. Uses direct Meta Cloud API ONLY.
// Creates NO sale, NO inventory movement, and NO finance posting.
export async function sendAuthorizedDemoReceipt(
 pool:Pool,
 env:NodeJS.ProcessEnv,
 input:{recipient?:string}={recipient:AUTHORIZED_DEMO_RECIPIENT},
 request:typeof fetch=fetch
):Promise<{status:string;providerId?:string;transport?:Route;recipient?:string;template?:string;fields?:string[]}>{
 const recipient=String(input?.recipient??'').trim();
 if(recipient!==AUTHORIZED_DEMO_RECIPIENT)return {status:'UNAUTHORIZED_RECIPIENT'};
 const token=(env.POS_META_ACCESS_TOKEN||env.WHATSAPP_ACCESS_TOKEN)?.trim();
 const version=(env.POS_META_GRAPH_VERSION||env.META_GRAPH_API_VERSION)?.trim();
 if(!token||!version||!/^v[1-9][0-9]\.0$/.test(version)||env.POS_META_PHONE_ID!==phone||env.POS_META_WABA_ID!==account){
  return {status:'DISABLED'};
 }
 const call=directCall(token,version,request);
 const readiness=await preflight(call);
 if(readiness!=='READY')return {status:readiness};
 const db=await pool.connect();
 try{
  const claimRow=await db.query(
   'select pos.claim_demo_receipt_v1($1,$2) as status',
   [recipient,new Date().toISOString()]
  );
  if(claimRow.rows[0]?.status!=='CLAIMED')return {status:'ALREADY_CLAIMED_DO_NOT_RESEND'};
  const date=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date()).replaceAll('/','-');
  const fields=[DEMO_DOC_ID,date,'35.00','ரொக்கம்','செலுத்தப்பட்டது'];
  const payload={
   messaging_product:'whatsapp',
   to:recipient.slice(1),
   type:'template',
   template:{
    name:POS_TAMIL_RECEIPT_TEMPLATE,
    language:{code:'ta'},
    components:[{type:'body',parameters:fields.map(text=>({type:'text',text}))}],
   },
  };
  const result=await sendReceipt(call,payload);
  try{
  await db.query(
   'select pos.record_demo_receipt_result_v1($1,$2,$3,$4)',
   [result.state,result.providerId??null,recipient,new Date().toISOString()]
  );
  }catch{
   // The external send already happened. Never imply it is safe to resend.
   return {status:result.state+'_RECORDING_PENDING',providerId:result.providerId,transport:'META_CLOUD_API',recipient,template:POS_TAMIL_RECEIPT_TEMPLATE,fields};
  }
  return {status:result.state,providerId:result.providerId,transport:'META_CLOUD_API',recipient,template:POS_TAMIL_RECEIPT_TEMPLATE,fields};
 }finally{db.release();}
}
