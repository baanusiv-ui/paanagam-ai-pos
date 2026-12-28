// Status folding adapted from wacrm 0.8.0 src/lib/whatsapp/message-status.ts.
// Copyright (c) 2026 Arnas Donauskas; MIT, see third_party/wacrm/LICENSE.
// POS owns purchase receipts only. This module never sends messages.
const deliveryLadder=['sent','delivered','read'] as const;
type DeliveryState='queued'|'claimed_review'|'accepted'|'sent'|'delivered'|'read'|'failed'|'rejected'|'suppressed'|'review';
type ReceiptEvidence={path:string;id:string;state?:string|null;saleId?:string|null;channel?:string|null;providerAccepted?:boolean|null};
const prefix='posInventory/branch_valayapatty/';
const acceptedStates=['ACCEPTED','REJECTED','REVIEW','SUPPRESSED'];
/** Classify immutable evidence without equating Meta acceptance with delivery.
 * A late failed event cannot downgrade delivered/read. Claims lacking a result
 * stay under review, never queued for another attempt. Only a POS_META
 * checkout outbox record can establish receipt identity. */
export function projectReceiptDelivery(rows:ReceiptEvidence[]){
 const receipts=new Map<string,ReceiptEvidence>();
 const claims=new Map<string,ReceiptEvidence>();
 const results=new Map<string,ReceiptEvidence>();
 const events=new Map<string,Set<string>>();
 for(const row of rows){
  if(typeof row.id!=='string'||!row.id||row.id.length>256)throw Error('Invalid receipt evidence');
  if(row.path===prefix+'receiptOutbox'){
   if(row.channel==='POS_META'&&row.saleId===row.id&&row.state==='QUEUED')receipts.set(row.id,row);
  }else if(row.path===prefix+'receiptClaims')claims.set(row.id,row);
  else if(row.path===prefix+'receiptResults')results.set(row.id,row);
  else if(row.path===prefix+'receiptDelivery'&&row.saleId&&row.state){
   const states=events.get(row.saleId)??new Set<string>();states.add(row.state);events.set(row.saleId,states);
  }
 }
 const counts:Record<DeliveryState,number>={queued:0,claimed_review:0,accepted:0,sent:0,delivered:0,read:0,failed:0,rejected:0,suppressed:0,review:0};
 for(const [id] of receipts){
  const claim=claims.get(id),result=results.get(id),delivery=events.get(id)??new Set<string>();
  let status:DeliveryState='queued';
  if(claim||result||delivery.size){
   if(claim?.state!=='CLAIMED'||!result||!acceptedStates.includes(result.state??''))status='claimed_review';
   else if(result.state==='REJECTED')status=delivery.size?'review':'rejected';
   else if(result.state==='SUPPRESSED')status=delivery.size?'review':'suppressed';
   else if(result.state==='REVIEW'||result.providerAccepted!==true)status='review';
   else{
    // Success ladder runs first, mirroring WACRM's furthest-reachable fold.
    const best=[...deliveryLadder].reverse().find(s=>delivery.has(s));
    status=best??'accepted';
    if(delivery.has('failed')&&(status==='accepted'||status==='sent'))status='failed';
    if([...delivery].some(s=>s!=='failed'&&!deliveryLadder.includes(s as typeof deliveryLadder[number])))status='review';
   }
  }
  counts[status]++;
 }
 const orphaned=new Set([...claims.keys(),...results.keys(),...events.keys()].filter(id=>!receipts.has(id))).size;
 return {total:receipts.size,counts,orphaned,reviewRequired:counts.claimed_review+counts.review+orphaned>0};
}
type Pool={connect():Promise<{query(sql:string,args?:unknown[]):Promise<{rows:ReceiptEvidence[]}>;release():void}>};
export async function receiptDeliverySummary(pool:Pool){
 const c=await pool.connect();
 try{
  // Only opaque receipt identities and state fields cross the query boundary.
  // Do not select phone, contact, message body, token, or provider message ID.
  const {rows}=await c.query("select collection_path as path,document_id as id,case when collection_path=$1 then body->>'status' else body->>'state' end as state,body->>'saleId' as \"saleId\",body->>'channel' as channel,coalesce(body->>'providerId' ~ '^wamid\\.[^[:space:]]{1,506}$',false) as \"providerAccepted\" from pos.checkout_candidate_documents where organization_id='paanagam' and outlet_id='branch_valayapatty' and collection_path=any($2::text[]) limit 4001",[prefix+'receiptOutbox',['receiptOutbox','receiptClaims','receiptResults','receiptDelivery'].map(x=>prefix+x)]);
  if(rows.length>4000)throw Error('Receipt history exceeds review limit');
  return {...projectReceiptDelivery(rows),dispatchEnabled:process.env.POS_META_RECEIPTS_ENABLED==='1',source:'POS_RECEIPT_LEDGER'};
 }finally{c.release()}
}
