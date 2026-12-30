import {describe,expect,it} from 'vitest';
import {dispatchNextReceipt,receiptReadiness,sendAuthorizedDemoReceipt} from '../services/expressReceipts';
import {POS_TAMIL_RECEIPT_TEMPLATE,POS_TAMIL_RECEIPT_TEMPLATE_ID,POS_TAMIL_RECEIPT_HEADER,POS_TAMIL_RECEIPT_BODY} from '../services/posTamilReceiptTemplate';

const phone='1538899789298059',waba='1153607770460877',branch='branch_valayapatty',root='posInventory/'+branch+'/',id='test-receipt-1';
const approved={id:POS_TAMIL_RECEIPT_TEMPLATE_ID,name:POS_TAMIL_RECEIPT_TEMPLATE,language:'ta',category:'UTILITY',status:'APPROVED',components:[{type:'HEADER',format:'TEXT',text:POS_TAMIL_RECEIPT_HEADER},{type:'BODY',text:POS_TAMIL_RECEIPT_BODY}]};
const sender={id:phone,display_phone_number:'+91 94887 13616'};
const createdAt='2026-12-17T12:00:00Z';
const sale={id,txId:id,branchId:branch,createdAt,cashierUid:'cashier',receiptConsent:{purpose:'POS_RECEIPT',capturedAt:createdAt,capturedByUid:'cashier'},customerPhone:'+919876543210',billNumber:'DEMO-001',totalPaise:3500,paymentMethod:'CASH',paymentStatus:'PAID'};
const env:NodeJS.ProcessEnv={POS_WEB_COMMERCIAL_APPROVED:'1',POS_META_APP_SECRET:'fixture-secret',POS_META_VERIFY_TOKEN:'fixture-verify',POS_META_RECEIPTS_ENABLED:'1',POS_META_ACCESS_TOKEN:'test-direct',POS_META_GRAPH_VERSION:'v22.0',POS_META_PHONE_ID:phone,POS_META_WABA_ID:waba,POS_RECEIPT_COMPOSIO_FALLBACK_ENABLED:'1',POS_COMPOSIO_API_KEY:'test-fallback',POS_COMPOSIO_CONNECTED_ACCOUNT_ID:'ca_test',POS_COMPOSIO_USER_ID:'test-pos'};
type Scenario='accepted'|'held'|'timeout'|'auth'|'policy'|'wrong-sender'|'unapproved'|'preflight-down';
function fixture(scenario:Scenario,overrides:NodeJS.ProcessEnv={},options:{missingConsent?:boolean;recordFailure?:boolean}={}){
 const requests:string[]=[],records:any[]=[];
 const pool={connect:async()=>({query:async(sql:string,args?:unknown[])=>{
  if(sql.startsWith('select q.document_id'))return {rows:[{document_id:id}]};
  if(sql.startsWith('select collection_path,body'))return {rows:[{collection_path:root+'sales',body:options.missingConsent?{...sale,receiptConsent:undefined}:sale},{collection_path:root+'checkoutCommands',body:{saleId:id,actorUid:'cashier'}}]};
  if(sql.startsWith('insert into')){if(options.recordFailure&&String(args?.[1]).endsWith('receiptResults'))throw Error('fixture recording failure');records.push(args?.[3]);return {rows:[]};}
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
 it('refuses send without both commercial release and signed status ingress',async()=>{
  for(const overrides of [{POS_WEB_COMMERCIAL_APPROVED:'0'},{POS_META_APP_SECRET:undefined,POS_META_VERIFY_TOKEN:undefined}]){
   const f=fixture('accepted',overrides);expect(await f.run()).toBe('DISABLED');expect(f.requests).toEqual([]);expect(f.records).toEqual([]);
  }
 });
 it('suppresses a queued sale without purchase-specific consent',async()=>{
  const f=fixture('accepted',{}, {missingConsent:true});expect(await f.run()).toBe('SUPPRESSED');expect(f.requests.some(r=>r.includes(':POST:'))).toBe(false);
 });
 it('preserves the accepted outcome when result recording fails',async()=>{
  const f=fixture('accepted',{}, {recordFailure:true});expect(await f.run()).toBe('ACCEPTED_RECORDING_PENDING');expect(f.requests.filter(r=>r.includes(':POST:'))).toEqual(['META:POST:messages']);expect(f.records[0]).toMatchObject({state:'CLAIMED'});
 });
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
 const testEnv:NodeJS.ProcessEnv={
  WHATSAPP_ACCESS_TOKEN:'secret-never-leaked',
  POS_META_GRAPH_VERSION:'v22.0',
  POS_META_PHONE_ID:phone,
  POS_META_WABA_ID:waba,
 };
 function demoPool(failRecording=false){
  let claimed=false;
  const queries:string[]=[];
  const recorded:unknown[][]=[];
  return {
   queries,
   recorded,
   pool:{connect:async()=>({query:async(sql:string,args?:unknown[])=>{
    queries.push(sql);
    if(/\binsert\s+into\b/i.test(sql))throw Object.assign(Error('permission denied for table checkout_candidate_documents'),{code:'42501'});
    if(sql.includes('pos.claim_demo_receipt_v1')){
     if(claimed)return {rows:[{status:'ALREADY_SENT'}]};
     claimed=true;
     return {rows:[{status:'CLAIMED'}]};
    }
    if(sql.includes('pos.record_demo_receipt_result_v1')){
     if(!claimed)throw Error('Demo receipt must be claimed before recording a result');
     if(failRecording)throw Error('Result recording failed');
     recorded.push(args??[]);
     return {rows:[]};
    }
    throw Error('Unexpected SQL: '+sql);
   },release(){}})},
  };
 }
 it('uses least-privilege SQL functions, rejects unauthorized recipients and concurrent duplicates',async()=>{
  const db=demoPool();
  const requests:string[]=[];
  let sentBody:any=null;
  const req:typeof fetch=async(input,init)=>{
   const url=String(input);
   requests.push(url);
   if(url.includes('/message_templates'))return new Response(JSON.stringify({data:[approved]}),{status:200});
   if(url.includes('/phone_numbers'))return new Response(JSON.stringify({data:[sender]}),{status:200});
   sentBody=JSON.parse(String(init?.body));
   return new Response(JSON.stringify({messages:[{id:'wamid.demo001'}]}),{status:200});
  };
  const bad=await sendAuthorizedDemoReceipt(db.pool,testEnv,{recipient:'+919876543210'},req);
  expect(bad).toEqual({status:'UNAUTHORIZED_RECIPIENT'});
  expect(requests).toEqual([]);
  expect(db.queries).toEqual([]);

  const [a,b]=await Promise.all([
   sendAuthorizedDemoReceipt(db.pool,testEnv,{recipient:'+917871797171'},req),
   sendAuthorizedDemoReceipt(db.pool,testEnv,{recipient:'+917871797171'},req),
  ]);
  const statuses=[a.status,b.status].sort();
  expect(statuses).toEqual(['ACCEPTED','ALREADY_CLAIMED_DO_NOT_RESEND']);
  const accepted=a.status==='ACCEPTED'?a:b;
  expect(accepted).toMatchObject({status:'ACCEPTED',providerId:'wamid.demo001',transport:'META_CLOUD_API',recipient:'+917871797171',template:POS_TAMIL_RECEIPT_TEMPLATE});
  expect(accepted.fields?.[0]).toBe('DEMO-001');
  expect(accepted.fields?.[2]).toBe('35.00');
  expect(accepted.fields?.[3]).toBe('ரொக்கம்');
  expect(accepted.fields?.[4]).toBe('செலுத்தப்பட்டது');
  expect(sentBody?.to).toBe('917871797171');
  expect(requests.filter(u=>u.endsWith('/messages'))).toHaveLength(1);
  expect(requests.some(u=>u.includes('composio'))).toBe(false);
  expect(db.queries.some(q=>/\binsert\s+into\b/i.test(q))).toBe(false);
  expect(db.recorded).toHaveLength(1);
  expect(db.recorded[0]?.[0]).toBe('ACCEPTED');
  expect(db.recorded[0]?.[1]).toBe('wamid.demo001');
  expect(JSON.stringify(accepted)).not.toContain('secret-never-leaked');
 });
 it('records REVIEW on uncertain Meta delivery without retrying',async()=>{
  const db=demoPool();
  const requests:string[]=[];
  const req:typeof fetch=async(input)=>{
   const url=String(input);
   requests.push(url);
   if(url.includes('/message_templates'))return new Response(JSON.stringify({data:[approved]}),{status:200});
   if(url.includes('/phone_numbers'))return new Response(JSON.stringify({data:[sender]}),{status:200});
   throw Error('network timeout after POST');
  };
  const res=await sendAuthorizedDemoReceipt(db.pool,testEnv,{recipient:'+917871797171'},req);
  expect(res).toMatchObject({status:'REVIEW',transport:'META_CLOUD_API',recipient:'+917871797171'});
  expect(res.providerId).toBeUndefined();
  expect(requests.filter(u=>u.endsWith('/messages'))).toHaveLength(1);
  expect(db.recorded[0]?.[0]).toBe('REVIEW');
  expect(db.recorded[0]?.[1]).toBeNull();
  const retry=await sendAuthorizedDemoReceipt(db.pool,testEnv,{recipient:'+917871797171'},req);
  expect(retry).toEqual({status:'ALREADY_CLAIMED_DO_NOT_RESEND'});
  expect(requests.filter(u=>u.endsWith('/messages'))).toHaveLength(1);
 });
 it('preserves Meta acceptance when recording fails and never resends',async()=>{
  const db=demoPool(true);
  let sends=0;
  const req:typeof fetch=async(input)=>{
   const url=String(input);
   if(url.includes('/message_templates'))return new Response(JSON.stringify({data:[approved]}),{status:200});
   if(url.includes('/phone_numbers'))return new Response(JSON.stringify({data:[sender]}),{status:200});
   sends++;
   return new Response(JSON.stringify({messages:[{id:'wamid.demo001'}]}),{status:200});
  };
  const result=await sendAuthorizedDemoReceipt(db.pool,testEnv,{recipient:'+917871797171'},req);
  expect(result).toMatchObject({status:'ACCEPTED_RECORDING_PENDING',providerId:'wamid.demo001'});
  expect(await sendAuthorizedDemoReceipt(db.pool,testEnv,{recipient:'+917871797171'},req)).toEqual({status:'ALREADY_CLAIMED_DO_NOT_RESEND'});
  expect(sends).toBe(1);
 });
});
