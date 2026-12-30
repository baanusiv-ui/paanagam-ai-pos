import {describe,it,expect} from 'vitest';
import {projectReceiptDelivery,receiptDeliverySummary} from './wacrmReceiptDelivery';
import {isPreviewReadOnlyAllowed} from '../../supabase-runtime/cors.mjs';
const p='posInventory/branch_valayapatty/';
const out=(id:string)=>({path:p+'receiptOutbox',id,saleId:id,state:'QUEUED',channel:'POS_META'});
const claim=(id:string)=>({path:p+'receiptClaims',id,state:'CLAIMED'});
const result=(id:string,state='ACCEPTED')=>({path:p+'receiptResults',id,state,providerAccepted:state==='ACCEPTED'});
const event=(saleId:string,state:string)=>({path:p+'receiptDelivery',id:saleId+'_'+state,saleId,state});
describe('MIT WACRM-adapted POS receipt status review',()=>{
 it('distinguishes queued, accepted, read, uncertain and failed without any dispatch',()=>{
  const rows=[out('q'),out('a'),claim('a'),result('a'),out('r'),claim('r'),result('r'),event('r','read'),event('r','sent'),event('r','failed'),
    out('u'),claim('u'),out('f'),claim('f'),result('f'),event('f','sent'),event('f','failed'),event('f','failed')];
  const before=JSON.stringify(rows);
  const view=projectReceiptDelivery(rows);
  expect(view).toMatchObject({total:5,counts:{queued:1,accepted:1,read:1,claimed_review:1,failed:1},reviewRequired:true,orphaned:0});
  expect(JSON.stringify(rows)).toBe(before);
 });
 it('projects only minimized receipt fields and never permits preview mutation',async()=>{
  let released=false;
  const result=await receiptDeliverySummary({connect:async()=>({query:async(sql,args)=>{
   expect(sql).not.toMatch(/customerPhone|recipientPhone|messageBody|select \*/i);
   expect(args?.[1]).toEqual(['receiptOutbox','receiptClaims','receiptResults','receiptDelivery'].map(x=>p+x));
   return {rows:[out('q')]};
  },release(){released=true;}})});
  expect(released).toBe(true);
  expect(result).toMatchObject({source:'POS_RECEIPT_LEDGER',total:1,counts:{queued:1}});
  expect(isPreviewReadOnlyAllowed('POST','/owner-admin',{op:'receiptDeliverySummary'})).toBe(false);
 });
 it('holds orphan or uncorrelated events, never presents acceptance as delivered',()=>{
  const view=projectReceiptDelivery([event('other','read'),out('x'),result('x'),out('y'),claim('y'),{...result('y'),providerAccepted:false},out('z'),claim('z'),result('z','REJECTED'),event('z','read')]);
  expect(view).toMatchObject({total:3,counts:{claimed_review:1,review:2,delivered:0,read:0},orphaned:1,reviewRequired:true});
 });
});
