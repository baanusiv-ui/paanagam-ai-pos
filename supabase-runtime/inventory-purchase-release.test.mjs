import {describe,it,expect} from 'vitest';
import {mountOwnerPreview,applyInventoryReleaseHold} from './inventory-release.mjs';

const draft={ingredients:[],purchases:[['INVOICE-1','2026-12-23','Supplier','','ing_milk','Milk','2','l','65','130','UPI','2026-12-24']]};
const confirm='a'.repeat(64);
function request(op,input,path='/api/candidate/cashier'){
 let middleware;
 mountOwnerPreview({use(fn){middleware=fn;}},{json(){return (_req,_res,next)=>next();}});
 let result;
 const res={status(code){result={code};return this;},json(body){result.body=body;return this;}};
 middleware({method:'POST',path,body:{op,input}},res,()=>{result='next';});
 return result;
}

describe('owner purchase release boundary',()=>{
 it('passes only the existing signed purchase-confirmation path to authenticated command handling',()=>{
  expect(request('inventoryImport',{draft,confirm})).toBe('next');
  expect(request('inventoryImport',{draft})).toBe('next');
  expect(request('inventoryImport',undefined)).toBe('next');
 });
 it('rejects malformed confirmations, mixed writes, and unrelated fields',()=>{
  for(const input of [{draft,confirm:'bad'}, {draft,confirm,extra:true},
    {draft:{ingredients:[['new']],purchases:[]},confirm},
    {draft:{ingredients:[['new']],purchases:draft.purchases},confirm},
    {draft:{ingredients:[],purchases:[]},confirm},
    {draft:{...draft,extra:true},confirm}]){
   expect(request('inventoryImport',input)).toMatchObject({code:409,body:{code:'OWNER_PREVIEW_ONLY'}});
  }
 });
 it('retains billing, payment, and unrelated write holds',()=>{
  for(const op of ['open','hold','checkout'])expect(request(op,{})).toMatchObject({code:409,body:{code:'COMMERCIAL_HOLD'}});
  for(const op of ['purchase','receive','savePrinter','saveMenuDisplay','editCatalogue','refund','close','physicalStock'])
   expect(request(op,{})).toMatchObject({code:409});
  expect(request('inventoryImport',{draft,confirm},'/api/candidate/finance')).toMatchObject({code:409});
  const env={POS_WEB_COMMERCIAL_APPROVED:'1',POS_DESKTOP_COMMERCIAL_APPROVED:'1',POS_META_RECEIPTS_ENABLED:'1',POS_PAYTM_ORDERS_ENABLED:'1'};
  applyInventoryReleaseHold(env);
  expect(Object.values(env).every(v=>v==='0')).toBe(true);
 });
});
