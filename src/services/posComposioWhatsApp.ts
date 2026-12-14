import type { DurableWhatsAppOutboxRecord } from './whatsappOutboxStore';
import { POS_TAMIL_RECEIPT_TEMPLATE, validTamilReceiptFields, isExactApprovedTamilTemplate } from './posTamilReceiptTemplate';
const WABA='1153607770460877', PHONE='1538899789298059', NUMBER='919488713616';
const BASE='https://backend.composio.dev/api/v3.1/tools/execute/proxy';
type Config={key:string;account:string;userId:string;version:string};
type Result={ok:boolean;statusCode:number;providerMessageId?:string;errorMessage?:string;ambiguous?:boolean};
type ProxyResult={status?:number;data?:{data?:Array<{id?:string;display_phone_number?:string;verified_name?:string;name?:string;language?:string;category?:string;status?:string;components?:{type?:string;format?:string;text?:string}[]}>;messages?:Array<{id?:string}>;error?:{code?:number}}};
export function posWhatsAppTransport(env:NodeJS.ProcessEnv):'META_CLOUD_API'|'COMPOSIO'|'INVALID'{
 const value=env.POS_WHATSAPP_TRANSPORT?.trim()||'META_CLOUD_API';
 return value==='COMPOSIO'||value==='META_CLOUD_API'?value:'INVALID';
}
export function getPosComposioConfig(env:NodeJS.ProcessEnv):Config|null{
 if(posWhatsAppTransport(env)!=='COMPOSIO')return null;
 const key=env.POS_COMPOSIO_API_KEY?.trim(),account=env.POS_COMPOSIO_CONNECTED_ACCOUNT_ID?.trim(),userId=env.POS_COMPOSIO_USER_ID?.trim();
 const version=env.META_GRAPH_API_VERSION?.trim()||'v22.0';
 if(!key||!account||!userId||!/^ca_[A-Za-z0-9_-]+$/.test(account)||!/^v\d+\.\d+$/.test(version))return null;
 if(env.WHATSAPP_PHONE_NUMBER_ID?.trim()!==PHONE||(env.WHATSAPP_WABA_ID||env.WHATSAPP_BUSINESS_ACCOUNT_ID)?.trim()!==WABA)return null;
 return {key,account,userId,version};
}
async function proxy(c:Config,endpoint:string,method:'GET'|'POST',body:object|null,request:typeof fetch){
 const response=await request(BASE,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{'x-api-key':c.key,'Content-Type':'application/json'},body:JSON.stringify({connected_account_id:c.account,user_id:c.userId,endpoint,method,body})});
 const result=await response.json().catch(()=>null) as ProxyResult|null;
 return {response,result};
}
export async function verifyPosComposioSender(c:Config,request:typeof fetch=fetch):Promise<boolean>{
 try{
  const {response,result}=await proxy(c,'https://graph.facebook.com/'+c.version+'/'+WABA+'/phone_numbers?fields=id,display_phone_number,verified_name&limit=100','GET',null,request);
  return response.ok&&result?.status===200&&Array.isArray(result.data?.data)&&result.data.data.some(p=>p.id===PHONE&&p.display_phone_number?.replace(/\D/g,'')===NUMBER&&p.verified_name?.trim()==='Paanagam');
 }catch{return false;}
}
export async function dispatchPosComposioReceipt(record:DurableWhatsAppOutboxRecord,c:Config,request:typeof fetch=fetch):Promise<Result>{
 const template=record.format==='TEMPLATE'&&record.purpose==='pos_receipt'&&record.language==='ta'&&record.templateName===POS_TAMIL_RECEIPT_TEMPLATE&&validTamilReceiptFields(record.tamilReceiptFields);
 const text=record.format==='TEXT'&&record.within24hWindow;
 if(record.category!=='TRANSACTIONAL'||(!text&&!template)||!record.consentVerified||!/^\+91[6-9]\d{9}$/.test(record.recipientPhone)||!record.messageBody.trim()||record.messageBody.length>4096)
  return {ok:false,statusCode:422,errorMessage:'Composio POS requires consented transactional text within the service window or an eligible Tamil receipt template.'};
 if(!await verifyPosComposioSender(c,request))return {ok:false,statusCode:503,errorMessage:'Dedicated POS Composio sender could not be verified; no send attempted.'};
 if(template){
  try{
   const {response,result}=await proxy(c,'https://graph.facebook.com/'+c.version+'/'+WABA+'/message_templates?name='+POS_TAMIL_RECEIPT_TEMPLATE+'&fields=id,name,status,category,language,components&limit=100','GET',null,request);
   if(!response.ok||result?.status!==200||!Array.isArray(result.data?.data)||!result.data.data.some(isExactApprovedTamilTemplate))return {ok:false,statusCode:422,errorMessage:'Exact Tamil utility template is not approved or has changed; no send attempted.'};
  }catch{return {ok:false,statusCode:503,errorMessage:'Tamil template approval could not be verified; no send attempted.'};}
 }
 try{
  const payload=template?{type:'template',template:{name:POS_TAMIL_RECEIPT_TEMPLATE,language:{code:'ta'},components:[{type:'body',parameters:record.tamilReceiptFields!.map(value=>({type:'text',text:value}))}]}}:{type:'text',text:{body:record.messageBody}};
  const {response,result}=await proxy(c,'https://graph.facebook.com/'+c.version+'/'+PHONE+'/messages','POST',{messaging_product:'whatsapp',to:record.recipientPhone.replace(/\D/g,''),...payload,biz_opaque_callback_data:record.id},request);
  const id=result?.data?.messages?.[0]?.id,status=result?.status;
  if(response.ok&&typeof status==='number'&&status>=200&&status<300&&typeof id==='string'&&id.startsWith('wamid.')&&id.length<=512)return {ok:true,statusCode:status,providerMessageId:id};
  const definitive=response.ok&&typeof status==='number'&&status>=400&&status<500&&status!==408&&typeof result?.data?.error?.code==='number';
  return {ok:false,statusCode:definitive?status!:503,ambiguous:!definitive,errorMessage:definitive?'Meta rejected the POS receipt.':'Composio acceptance is unknown. Reconcile before retrying.'};
 }catch{return {ok:false,statusCode:503,ambiguous:true,errorMessage:'Composio acceptance is unknown. Reconcile before retrying.'};}
}
