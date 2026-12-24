import {describe,expect,it} from 'vitest';
import {dispatchNextReceipt,receiptReadiness,sendAuthorizedDemoReceipt} from '../services/expressReceipts';
import {POS_TAMIL_RECEIPT_TEMPLATE,POS_TAMIL_RECEIPT_TEMPLATE_ID,POS_TAMIL_RECEIPT_HEADER,POS_TAMIL_RECEIPT_BODY} from '../services/posTamilReceiptTemplate';

const phone='1538899789298059',waba='1153607770460877',branch='branch_valayapatty',root='posInventory/'+branch+'/',id='test-receipt-1';
const approved={id:POS_TAMIL_RECEIPT_TEMPLATE_ID,name:POS_TAMIL_RECEIPT_TEMPLATE,language:'ta',category:'UTILITY',status:'APPROVED',components:[{type:'HEADER',format:'TEXT',text:POS_TAMIL_RECEIPT_HEADER},{type:'BODY',text:POS_TAMIL_RECEIPT_BODY}]};
const sender={id:phone,display_phone_number:'+91 94887 13616'};
const createdAt='2026-12-17T12:00:00Z';
const sale={id,txId:id,branchId:branch,createdAt,cashierUid:'cashier',receiptConsent:{purpose:'POS_RECEIPT',capturedAt:createdAt,capturedByUid:'cashier'},customerPhone:'+919876543210',billNumber:'DEMO-001',totalPaise:3500,paymentMethod:'CASH',paymentStatus:'PAID'};
const env:NodeJS.ProcessEnv={POS_META_RECEIPTS_ENABLED:'1',POS_META_ACCESS_TOKEN:'test-direct',POS_META_GRAPH_VERSION:'v22.0',POS_META_PHONE_ID:phone,POS_META_WABA_ID:waba,POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED:'1',POS_COMPOSIO_API_KEY:'test-fallback',POS_COMPOSIO_CONNECTED_ACCOUNT_ID:'ca_test',POS_COMPOSIO_USER_ID:'test-pos'};
type Scenario='accepted'|'held'|'timeout'|'auth'|'policy'|'wrong-sender'|'unapproved'|'preflight-down';
function fixture(scenario:Scenario,overrides:NodeJS.ProcessEnv={}){
 const requests:string[]=[],records:any[]=[];
 const pool={connect:async()=>({query:async(sql:string,args?:unknown[])=>{
  if(sql.startsWith('select q.document_id'))return {rows:[{document_id:id}]};
  if(sql.startsWith('select collection_path,body'))return {rows:[{collection_path:root+'sales',body:sale},{collection_path:root+'checkoutCommands',body:{saleId:id,actorUid:'cashier'}}]};
  if(sql.startsWith('insert into')){records.push(args?.[3]);return {rows:[]};}
  throw Error('Unexpected query');
 },release(){}})};
 const request:typeof fetch=async(input,init)=>{
  const proxy=String(input).startsWith('https://backend.composio.dev/');
  const wrapped=proxy?JSON.parse(String(init?.body)):null;
  const endpoint=proxy?wrapped.endpoint:String(input);
  const method=proxy?wrapped.method:init?.method;
  requests.push((proxy?'COMPOSIO':'META')+':'+method+':'+endpoint.split('?')[0].split('/').pop());
  let status=200,data:any;
  if(endpoint.includes('/message_templates')){
   if(!proxy&&scenario==='preflight-down')throw Error('GET unavailable');
   data={data:[!proxy&&scenario==='unapproved'?{...approved,status:'PAUSED'}:approved]};
  }else if(endpoint.includes('/phone_numbers')){
   data={data:[!proxy&&scenario==='wrong-sender'?{...sender,id:'other'}:sender]};
  }else{
   if(!proxy&&scenario==='timeout')throw Error('POST uncertain');
   if(!proxy&&(scenario==='auth'||scenario==='policy')){status=400;data={error:{code:scenario==='auth'?190:131049}};}
   else data={messages:[{id:'wamid.test',message_status:scenario==='held'?'held_for_quality_assessment':'accepted'}]};
  }
  return new Response(JSON.stringify(proxy?{status,data}:data),{status:proxy?200:status});
 };
 return {requests,records,inspect:()=>receiptReadiness({...env,...overrides},request),run:()=>dispatchNextReceipt(pool,{...env,...overrides},request)};
}
describe('Supabase receipt direct-first routing',()=>{
 it.each(['accepted','held'] as const)('never falls back after %s',async scenario=>{
  const f=fixture(scenario);
  expect(await f.run()).toBe('ACCEPTED');
  expect(f.requests.filter(x=>x.includes(':POST:'))).toEqual(['META:POST:messages']);
  expect(f.records[1]).toMatchObject({state:'ACCEPTED',providerId:'wamid.test',transport:'META_CLOUD_API'});
 });
 it('never resends after an uncertain POST',async()=>{
  const f=fixture('timeout');
  expect(await f.run()).toBe('REVIEW');
  expect(f.requests.filter(x=>x.includes(':POST:'))).toEqual(['META:POST:messages']);
 });
 it('allows fallback after explicit invalid-token rejection',async()=>{
  const f=fixture('auth');
  expect(await f.run()).toBe('ACCEPTED');
  expect(f.requests.filter(x=>x.includes(':POST:'))).toEqual(['META:POST:messages','COMPOSIO:POST:messages']);
  expect(f.records[1]).toMatchObject({transport:'COMPOSIO',state:'ACCEPTED'});
 });
 it('allows fallback before a POST when direct preflight is unavailable',async()=>{
  const f=fixture('preflight-down');
  expect(await f.run()).toBe('ACCEPTED');
  expect(f.requests.filter(x=>x.includes(':POST:'))).toEqual(['COMPOSIO:POST:messages']);
 });
 it('does not bypass policy rejection',async()=>{
  const f=fixture('policy');
  expect(await f.run()).toBe('REJECTED');
  expect(f.requests.filter(x=>x.includes(':POST:'))).toEqual(['META:POST:messages']);
 });
 it.each([['unapproved','UNAPPROVED'],['wrong-sender','WRONG_SENDER']] as const)('fails closed on %s',async(scenario,expected)=>{
  const f=fixture(scenario);
  expect(await f.run()).toBe(expected);
  expect(f.requests.some(x=>x.startsWith('COMPOSIO')||x.includes(':POST:'))).toBe(false);
  expect(f.records).toEqual([]);
 });
 it('leaves fallback disabled unless explicitly enabled',async()=>{
  const f=fixture('auth',{POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED:undefined});
  expect(await f.run()).toBe('REJECTED');
  expect(f.requests.filter(x=>x.includes(':POST:'))).toEqual(['META:POST:messages']);
 });
});

describe('POS receipt provisioning without sends',()=>{
 it('verifies both routes without claims or sends while held',async()=>{
  const f=fixture('accepted',{POS_META_RECEIPTS_ENABLED:'0',POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED:'0'});
  const result=await f.inspect();
  expect(result).toMatchObject({direct:'READY',fallback:'READY',fallbackEnabled:false});
  expect(f.requests).toEqual(['META:GET:phone_numbers','META:GET:message_templates','COMPOSIO:GET:phone_numbers','COMPOSIO:GET:message_templates']);
  expect(f.records).toEqual([]);
  expect(JSON.stringify(result)).not.toMatch(/test-direct|test-fallback|ca_test|test-pos|wamid/);
 });
 it('never silently makes the backup transport primary',async()=>{
  const f=fixture('accepted',{POS_META_ACCESS_TOKEN:undefined,WHATSAPP_ACCESS_TOKEN:undefined});
  expect(await f.run()).toBe('DISABLED');
  expect(f.requests).toEqual([]);
 });
 it('accepts existing WHATSAPP_ACCESS_TOKEN for direct Meta Cloud API without Composio',async()=>{
  const f=fixture('accepted',{
   POS_META_ACCESS_TOKEN:undefined,
   WHATSAPP_ACCESS_TOKEN:'test-whatsapp-secret',
   POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED:'0',
  });
  expect(await f.run()).toBe('ACCEPTED');
  expect(f.requests).toEqual(['META:GET:message_templates','META:GET:phone_numbers','META:POST:messages']);
  expect(f.requests.some(x=>x.startsWith('COMPOSIO:'))).toBe(false);
  expect(f.records[1]).toMatchObject({state:'ACCEPTED',providerId:'wamid.test',transport:'META_CLOUD_API'});
 });
 it('skips all requests on mismatched config',async()=>{
  const f=fixture('accepted',{POS_META_PHONE_ID:'other'});
  expect(await f.inspect()).toMatchObject({direct:'NOT_CHECKED',fallback:'NOT_CHECKED'});
  expect(f.requests).toEqual([]);
 });
 it.each([['wrong-sender','WRONG_SENDER'],['unapproved','UNAPPROVED'],['preflight-down','UNAVAILABLE']] as const)('reports %s per route',async(scenario,expected)=>{
  const f=fixture(scenario);
  expect(await f.inspect()).toMatchObject({direct:expected,fallback:'READY'});
  expect(f.requests.some(x=>x.includes(':POST:'))).toBe(false);
 });
});

describe('Single-use owner DEMO-001 direct Meta receipt test',()=>{
 it('sends DEMO-001 once via direct Meta only and rejects duplicates and unauthorized recipients',async()=>{
  const claims=new Set<string>(),requests:string[]=[];
  let sentBody:any=null;
  const pool={connect:async()=>({query:async(sql:string,args?:unknown[])=>{
   if(String(args?.[1]??'').includes('receiptDemoClaims')){
    const id=String(args?.[2]);
    if(claims.has(id))throw Object.assign(Error('duplicate'),{code:'23505'});
    claims.add(id);
    return {rows:[]};
   }
   return {rows:[]};
  },release(){}})};
  const req:typeof fetch=async(input,init)=>{
   const url=String(input);
   requests.push(url);
   if(url.includes('/message_templates'))return new Response(JSON.stringify({data:[approved]}),{status:200});
   if(url.includes('/phone_numbers'))return new Response(JSON.stringify({data:[sender]}),{status:200});
   sentBody=JSON.parse(String(init?.body));
   return new Response(JSON.stringify({messages:[{id:'wamid.demo001'}]}),{status:200});
  };
  const testEnv:NodeJS.ProcessEnv={
   WHATSAPP_ACCESS_TOKEN:'secret-never-leaked',
   POS_META_GRAPH_VERSION:'v22.0',
   POS_META_PHONE_ID:phone,
   POS_META_WABA_ID:waba,
  };
  const bad=await sendAuthorizedDemoReceipt(pool,testEnv,{recipient:'+919876543210'},req);
  expect(bad).toEqual({status:'UNAUTHORIZED_RECIPIENT'});
  expect(requests).toEqual([]);

  const first=await sendAuthorizedDemoReceipt(pool,testEnv,{recipient:'+917871797171'},req);
  expect(first).toMatchObject({status:'ACCEPTED',providerId:'wamid.demo001',transport:'META_CLOUD_API',recipient:'+917871797171',template:POS_TAMIL_RECEIPT_TEMPLATE});
  expect(first.fields?.[0]).toBe('DEMO-001');
  expect(first.fields?.[2]).toBe('35.00');
  expect(first.fields?.[3]).toBe('ரொக்கம்');
  expect(first.fields?.[4]).toBe('செலுத்தப்பட்டது');
  expect(sentBody?.to).toBe('917871797171');
  expect(requests.some(u=>u.includes('composio'))).toBe(false);
  expect(JSON.stringify(first)).not.toContain('secret-never-leaked');

  const second=await sendAuthorizedDemoReceipt(pool,testEnv,{recipient:'+917871797171'},req);
  expect(second).toEqual({status:'ALREADY_SENT'});
 });
});
