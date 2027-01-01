import {describe,it,expect} from 'vitest';
import {reviewWaBatch,signWaBatchReview,verifyWaBatchReview} from './waBatchReview';
import {parseWaBatchDraft} from './waBatchDrafts';
import {reconcileInventoryBaseline} from './posInventoryBaseline';
import type {Ingredient,PurchaseBatch,Recipe,StockMovement} from '../types/domain';
const branchId='branch_valayapatty',at='2027-01-01T04:30:00.000Z',now='2027-01-01T04:34:00.000Z',received='2027-01-01T04:31:00.000Z',key='wa-batch-'+'a'.repeat(32);
const actor={uid:'owner',role:'OWNER' as const,branchId,name:'Owner'};
const draft=parseWaBatchDraft('batch/Coffee Decoction/500ml/450ml/01.01.27 10:00/03.01.27 10:00',received,key)!;
const secret='b'.repeat(64),stamp=1798778040;
function fixture(){
 const raw=(id:string,name:string,unit:'g'|'ml'):Ingredient=>({id,name,tamilName:'',unit,storageUnit:unit,category:'raw',perishable:false,reorderLevel:0,safetyStock:0,active:true});
 const output={...raw('out','Coffee Decoction','ml'),perishable:true,shelfLifeDays:2,defaultClassification:'SEMI_FINISHED' as const,semiFinishedRecipeId:'recipe'};
 const ingredients=[raw('powder','Powder','g'),raw('water','Water','ml'),output];
 const recipe:Recipe={id:'recipe',productId:'out',targetType:'SEMI_FINISHED',semiFinishedIngredientId:'out',name:'Coffee Decoction',approved:true,version:2,batchSizeUnit:'ml',batchSizeQty:500,expectedYieldQty:500,yieldPortions:1,energyAllocationPaise:0,packagingCostPaise:0,updatedAt:'2026-12-30T00:00:00Z',ingredients:[{ingredientId:'powder',qtyPerBatch:100,unit:'g',prepLossPercent:0,cookLossPercent:0},{ingredientId:'water',qtyPerBatch:500,unit:'ml',prepLossPercent:0,cookLossPercent:0}]};
 const lot=(id:string,qty:number,rate:number):PurchaseBatch=>({id:'lot_'+id,branchId,ingredientId:id,supplierId:'supplier',batchCode:id,initialQty:qty,remainingQty:qty,unitCostPaise:rate,originalInvoiceTotalPaise:qty*rate,remainingInvoiceValuePaise:qty*rate,receivedAt:'2026-12-30T00:00:00Z',status:'ACTIVE',sourceType:'PURCHASE'});
 const lots=[lot('powder',200,10),lot('water',1000,1)];
 const manifest={...reconcileInventoryBaseline(branchId,ingredients,lots),branchId,state:'RECONCILED_READ_ONLY' as const,preparedBy:'one',verifiedBy:'two',sourceRevision:'test',legacyWritesFrozen:true};
 return {ingredients,lots,recipes:[recipe],products:[],finished:[],movements:[] as StockMovement[],manifest};
}
describe('WhatsApp production read-only review pilot',()=>{
 it('reconciles actual yield, FIFO, 48h and balanced journal without changing fixture',()=>{
  const f=fixture(),before=structuredClone(f),r=reviewWaBatch(draft,actor,f,now);
  expect(r).toMatchObject({postingEnabled:false,recipeId:'recipe',recipeVersion:2,rawCostPaise:1500,wasteCostPaise:150,outputValuePaise:1350,journalDebitPaise:1500,journalCreditPaise:1500,actualQty:450,preparedAt:at,expiresAt:'2027-01-03T04:30:00.000Z'});
  expect(r.consumed).toHaveLength(2);expect(f).toEqual(before);
 });
 it('rejects unapproved/ambiguous recipe and missing revision chronology',()=>{
  const f=fixture();f.recipes[0].approved=false;expect(()=>reviewWaBatch(draft,actor,f,now)).toThrow(/approved/);
  f.recipes[0].approved=true;f.recipes.push({...f.recipes[0],id:'copy'});expect(()=>reviewWaBatch(draft,actor,f,now)).toThrow(/approved/);
  f.recipes.pop();delete f.recipes[0].updatedAt;expect(()=>reviewWaBatch(draft,actor,f,now)).toThrow(/revision/);
 });
 it('rejects historical, future, wrong expiry and intervening movement',()=>{
  const f=fixture();expect(()=>reviewWaBatch(draft,actor,f,'2027-01-01T05:00:00.000Z')).toThrow(/chronology/);
  expect(()=>reviewWaBatch({...draft,expiresAt:'2027-01-03T05:30:00.000Z'},actor,f,now)).toThrow(/48-hour/);
  f.movements.push({ingredientId:'powder',createdAt:received} as StockMovement);
  expect(()=>reviewWaBatch(draft,actor,f,now)).toThrow(/Intervening/);
 });
 it('rejects stale raw lot manifest and non-owner',()=>{
  const f=fixture();f.lots[0].remainingQty--;
  expect(()=>reviewWaBatch(draft,actor,f,now)).toThrow(/baseline/);
  expect(()=>reviewWaBatch(draft,{...actor,role:'CASHIER'},fixture(),now)).toThrow(/Owner/);
 });
 it('only accepts exact owner/session/review and rejects tampering and expiry',()=>{
  const f=fixture(),r=reviewWaBatch(draft,actor,f,now),token=signWaBatchReview(secret,'owner','session',r,stamp);
  expect(verifyWaBatchReview(secret,'owner','session',r,token,stamp+20)).toBe(true);
  expect(verifyWaBatchReview(secret,'owner','other',r,token,stamp+20)).toBe(false);
  expect(verifyWaBatchReview(secret,'other','session',r,token,stamp+20)).toBe(false);
  expect(verifyWaBatchReview(secret,'owner','session',{...r,actualQty:451},token,stamp+20)).toBe(false);
  expect(verifyWaBatchReview(secret,'owner','session',r,token,stamp+180)).toBe(false);
  f.recipes[0].version++;const changed=reviewWaBatch(draft,actor,f,now);
  expect(verifyWaBatchReview(secret,'owner','session',changed,token,stamp+20)).toBe(false);
 });
});
