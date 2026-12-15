import {committedTamilReceiptFields,isExactApprovedTamilTemplate,POS_TAMIL_RECEIPT_TEMPLATE} from './posTamilReceiptTemplate';

type Pool={connect():Promise<{query(sql:string,args?:unknown[]):Promise<{rows:any[]}>;release():void}>};
const branch='branch_valayapatty',root='posInventory/'+branch+'/';
const phone='1538899789298059',account='1153607770460877';
const table='pos.checkout_candidate_documents';
const scope="organization_id='paanagam' and outlet_id='branch_valayapatty'";

// Claim commits before the external POST. Never replay a claim after a crash or uncertain response.
export async function dispatchNextReceipt(pool:Pool,env:NodeJS.ProcessEnv,request=fetch){
 const token=env.POS_META_ACCESS_TOKEN,version=env.POS_META_GRAPH_VERSION;
 if(env.POS_META_RECEIPTS_ENABLED!=='1'||!token||!version||!/^v[1-9][0-9]\.0$/.test(version)
  ||env.POS_META_PHONE_ID!==phone||env.POS_META_WABA_ID!==account)return 'DISABLED';
 const db=await pool.connect();
 try{
  const record=async(path:string,id:string,state:string,providerId?:string)=>{
   await db.query("insert into "+table+" (organization_id,outlet_id,collection_path,document_id,body) values ('paanagam',$1,$2,$3,$4)",
    [branch,root+path,id,{id,state,providerId,at:new Date().toISOString()}]);
  };
  const pending=await db.query("select q.document_id from "+table+" q where "+scope+
   " and q.collection_path=$1 and q.body->>'status'='QUEUED' and q.body->>'channel'='POS_META' and q.body->>'saleId'=q.document_id"+
   " and not exists (select 1 from "+table+" c where c.collection_path=$2 and c.document_id=q.document_id and c.organization_id=q.organization_id and c.outlet_id=q.outlet_id) order by q.document_id limit 1",
   [root+'receiptOutbox',root+'receiptClaims']);
  const id=pending.rows[0]?.document_id;
  if(!id)return 'EMPTY';
  const call=(path:string,body?:object)=>request('https://graph.facebook.com/'+version+'/'+path,{
   method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
   redirect:'error',signal:AbortSignal.timeout(8000),body:body?JSON.stringify(body):undefined});
  const approval=await call(account+'/message_templates?fields=id,name,language,category,status,components&name='+POS_TAMIL_RECEIPT_TEMPLATE);
  if(!approval.ok||!(await approval.json()).data?.some(isExactApprovedTamilTemplate))return 'UNAPPROVED';
  const sender=await call(account+'/phone_numbers?fields=id,display_phone_number');
  if(!sender.ok||!(await sender.json()).data?.some((p:any)=>p.id===phone&&p.display_phone_number?.replace(/\D/g,'')==='919488713616'))return 'WRONG_SENDER';
  try{await record('receiptClaims',id,'CLAIMED');}
  catch(e:any){if(e.code==='23505')return 'CLAIMED';throw e;}
  const rows=(await db.query("select collection_path,body from "+table+" where "+scope+" and document_id=$1 and collection_path in ($2,$3)",[id,root+'sales',root+'checkoutCommands'])).rows;
  const read=(path:string)=>rows.find(r=>r.collection_path===root+path)?.body;
  const sale=read('sales');
  const digits=String(sale?.customerPhone??'').replace(/[\s()+-]/g,'');
  const recipient='+91'+digits.slice(-10);
  const fields=committedTamilReceiptFields(sale,read('checkoutCommands'),branch,id,recipient);
  if(!fields){await record('receiptResults',id,'SUPPRESSED');return 'SUPPRESSED';}
  let state='REVIEW',providerId:string|undefined;
  try{
   const response=await call(phone+'/messages',{messaging_product:'whatsapp',to:recipient.slice(1),type:'template',
    template:{name:POS_TAMIL_RECEIPT_TEMPLATE,language:{code:'ta'},components:[{type:'body',parameters:fields.map(text=>({type:'text',text}))}]}});
   const data=await response.json(),mid=data.messages?.[0]?.id;
   if(response.ok&&typeof mid==='string'&&/^wamid\.[^\s]{1,506}$/.test(mid)){state='ACCEPTED';providerId=mid;}
   else if(response.status>=400&&response.status<500&&response.status!==408&&typeof data.error?.code==='number')state='REJECTED';
  }catch{/* No automatic retry after an ambiguous POST. */}
  await record('receiptResults',id,state,providerId);
  return state;
 }finally{db.release();}
}
