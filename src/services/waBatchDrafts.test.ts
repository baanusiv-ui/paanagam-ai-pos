import {describe,it,expect} from 'vitest';
import {parseWaBatchDraft,reviewWaBatchRows} from './waBatchDrafts';
const key='wa-batch-'+'a'.repeat(32), stamp='2027-01-01T05:20:00Z';
const good='batch/Coffee Decoction/1l/850ml/01.01.27 10:00/03.01.27 10:00';
describe('WhatsApp production draft',()=>{
 it('normalizes units and real IST timestamps without creating transactions',()=>{expect(parseWaBatchDraft(good,stamp,key)).toMatchObject({key,recipeLabel:'Coffee Decoction',plannedQty:1000,actualQty:850,unit:'ml',preparedAt:'2027-01-01T04:30:00.000Z',expiresAt:'2027-01-03T04:30:00.000Z',status:'PENDING_OWNER_REVIEW'});});
 it('accepts Tamil command and whole counted output',()=>expect(parseWaBatchDraft('உற்பத்தி/வடை/30nos/25pcs/01.01.27 10:00/01.01.27 20:00',stamp,key)).toMatchObject({unit:'nos',actualQty:25}));
 for(const [label,value] of Object.entries({purchase:'milk/4l/₹60/cash/Anand/03.01.27',impossibleDate:good.replace('01.01.27','31.02.27'),futurePrep:good.replace('01.01.27 10:00','01.01.27 23:00'),reversedExpiry:good.replace('03.01.27','31.12.26'),overYield:good.replace('850ml','1500ml'),wrongUnit:good.replace('850ml','850g'),zero:good.replace('850ml','0ml'),fractionalCount:good.replace('1l/850ml','10nos/8.5nos'),badControl:good.replace('Coffee','Coffee\n'),extraField:good+'/cash'}))it('rejects '+label,()=>expect(parseWaBatchDraft(value,stamp,key)).toBeNull());
 it('rejects arbitrary source keys',()=>expect(parseWaBatchDraft(good,stamp,'unchecked')).toBeNull());
});

it('deduplicates identical messages, blocks conflicting keys and reports rejected inputs',()=>{
 const r={key,message:good,receivedAt:stamp};
 expect(reviewWaBatchRows([r,r])).toMatchObject({drafts:[{key}],rejectedCount:0,conflictCount:0});
 expect(reviewWaBatchRows([r,{...r,message:good.replace('850ml','800ml')},r])).toMatchObject({drafts:[],conflictCount:1});
 expect(reviewWaBatchRows([r,{...r,message:'invalid'}])).toMatchObject({drafts:[],rejectedCount:1,conflictCount:1});
 expect(reviewWaBatchRows([null,{key:'bad',message:good,receivedAt:stamp}])).toMatchObject({drafts:[],rejectedCount:2});
});
it('flags already expired production evidence and rejects a timezone-free arrival timestamp',()=>{
 expect(parseWaBatchDraft(good,'2027-01-04T01:00:00Z',key)?.expiredOnReceipt).toBe(true);
 expect(parseWaBatchDraft(good,'2027-01-01T10:50:00',key)).toBeNull();
});
