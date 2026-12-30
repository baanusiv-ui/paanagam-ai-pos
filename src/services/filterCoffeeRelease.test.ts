import {expect,it} from 'vitest';
import {planInitialFilterCoffeeRelease,filterCoffeeHasStock,type FilterCoffeeReleaseInput,type FilterCoffeeReleaseSnapshot,coffeeReleaseIds as ids} from './filterCoffeeRelease';
import {reconcileInventoryBaseline,finishedInventoryDigest} from './posInventoryBaseline';
import {planSharedCheckout} from '../engines/sharedCheckoutEngine';
import type {Ingredient,Product,PurchaseBatch,Shift} from '../types/domain';
const branch='branch_valayapatty',at='2026-12-29T13:30:00.000Z',now='2026-12-29T13:41:00Z';
const input:FilterCoffeeReleaseInput={powderGrams:50,waterMl:250,actualYieldMl:160,preparedAt:at,refrigerated:true,rawNotAlreadyDeducted:true,allOutputRemaining:true,publishWeb:true};
const actor={uid:'verified_owner',role:'OWNER' as const,branchId:branch,name:'Owner'};
function fixture():FilterCoffeeReleaseSnapshot{
 const ing=(id:string,name:string,unit:'g'|'ml',perishable=false):Ingredient=>({id,name,tamilName:'',unit,storageUnit:unit,category:'Raw materials',perishable,reorderLevel:0,safetyStock:0,active:true,defaultClassification:'RAW_MATERIAL'});
 const ingredients=[ing(ids.powder,'Coffee Powder','g'),ing(ids.water,'Water','ml'),ing(ids.milk,'Milk','ml',true),ing(ids.sugar,'Sugar','g')];
 const lot=(id:string,ingredientId:string,qty:number,rate:number,expiryDate?:string):PurchaseBatch=>({id,ingredientId,branchId:branch,batchCode:id,supplierId:'test_supplier',initialQty:qty,remainingQty:qty,receivedAt:'2026-12-28T00:00:00Z',unitCostPaise:rate,originalInvoiceTotalPaise:qty*rate,remainingInvoiceValuePaise:qty*rate,expiryDate,status:'ACTIVE',sourceType:'PURCHASE'});
 const lots=[lot('powder',ids.powder,500,80),lot('water',ids.water,1000,2.5),lot('milk',ids.milk,1000,6.5,'2026-12-31'),lot('sugar',ids.sugar,100,6.5)];
 const product:Product={id:ids.product,sku:'PNG-002',barcode:'',name:'Filter Coffee',tamilName:'',category:'Coffee',department:'BEVERAGE',pricePaise:2000,taxRatePercent:0,taxInclusive:false,productType:'RECIPE',available:false,packagingCostPaise:0,description:'',allergens:[],modifiers:[],isVeg:true};
 const manifest={branchId:branch,state:'RECONCILED_READ_ONLY' as const,legacyWritesFrozen:true,preparedBy:'a',verifiedBy:'b',sourceRevision:'fixture',...reconcileInventoryBaseline(branch,ingredients,lots),finishedDigest:finishedInventoryDigest([])};
 return {ingredients,products:[product],recipes:[],lots,finished:[],production:[],productionJournals:[],manifest};
}
it('previews only the exact first release, leaves source unchanged and deducts decoction instead of powder',()=>{
 const s=fixture(),before=structuredClone(s),p=planInitialFilterCoffeeRelease(s,input,actor,now);
 expect(s).toEqual(before);expect(p.portions).toBe(8);expect(p.afterProduct.pricePaise).toBe(2000);
 expect(p.outputLot).toMatchObject({remainingQty:160,expiresAt:'2026-12-31T13:30:00.000Z',sourceType:'PRODUCTION'});
 expect(p.rawChanges.map(c=>[c.before.ingredientId,c.after.remainingQty])).toEqual([[ids.powder,450],[ids.water,750]]);
 expect(p.afterManifest.valuePaise).toBe(p.beforeManifest.valuePaise);
 const cashier={uid:'cashier',role:'CASHIER' as const,branchId:branch,name:'Cashier'};
 const shift:Shift={id:'shift',branchId:branch,cashierUid:cashier.uid,cashierName:cashier.name,deviceId:'fixture',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:at};
 const lots=[...s.lots.map(l=>p.rawChanges.find(c=>c.before.id===l.id)?.after??l),p.outputLot];
 const args={actor:cashier,shift,products:[p.afterProduct],recipes:[p.batchRecipe,p.drinkRecipe],ingredients:[...s.ingredients,p.ingredient],batches:lots,finishedStockPresent:false,production:[p.production],productionJournals:[p.journal],billNumber:'TEST',day:'2026-12-29',now,input:{txId:'test',shiftId:'shift',orderType:'DINE_IN' as const,lines:[{productId:ids.product,qty:1,modifierIds:[]}],discountPercent:0,payments:[{method:'CASH' as const,amountPaise:2000}]}};
 const sale=planSharedCheckout(args);
 expect(sale.movements.map(m=>[m.ingredientId,m.qtyDeltaBase])).toEqual([[ids.decoction,-20],[ids.milk,-70],[ids.sugar,-5]]);
 expect(sale.sale.totalPaise).toBe(2000);expect(sale.batches.find(l=>l.ingredientId===ids.decoction)?.remainingQty).toBe(140);
 expect(sale.batches.find(l=>l.ingredientId===ids.powder)?.remainingQty).toBe(450);
 expect(()=>planSharedCheckout({...args,batches:lots.filter(l=>l.ingredientId!==ids.decoction)})).toThrow();
});
it('rejects unauthenticated, already released, stale and physically unconfirmed inputs',()=>{
 const s=fixture();
 expect(()=>planInitialFilterCoffeeRelease(s,input,{...actor,role:'CASHIER'},now)).toThrow();
 for(const v of [{...input,refrigerated:false},{...input,rawNotAlreadyDeducted:false},{...input,allOutputRemaining:false},{...input,waterMl:251},{...input,actualYieldMl:161},{...input,preparedAt:'2026-12-30T00:00:00.000Z'}])expect(()=>planInitialFilterCoffeeRelease(s,v as FilterCoffeeReleaseInput,actor,now)).toThrow();
 expect(()=>planInitialFilterCoffeeRelease(s,input,actor,'2026-12-31T13:30:00Z')).toThrow();
 expect(()=>planInitialFilterCoffeeRelease({...s,products:s.products.map(x=>({...x,available:true}))},input,actor,now)).toThrow();
 expect(()=>planInitialFilterCoffeeRelease({...s,lots:s.lots.map(x=>({...x,remainingQty:0}))},input,actor,now)).toThrow();
});

it('publishes only while verified unexpired decoction, milk and sugar cover a full portion',()=>{
 const s=fixture(),p=planInitialFilterCoffeeRelease(s,input,actor,now);
 const ingredients=[...s.ingredients,p.ingredient],recipes=[p.batchRecipe,p.drinkRecipe],lots=[...s.lots,p.outputLot];
 const eligible=(stock:PurchaseBatch[],at=now)=>filterCoffeeHasStock(p.afterProduct,ingredients,recipes,stock,[p.production],[p.journal],at);
 expect(eligible(lots)).toBe(true);
 expect(eligible(lots,'2026-12-31T13:30:00.000Z')).toBe(false);
 expect(eligible(lots.filter(l=>l.ingredientId!==ids.milk))).toBe(false);
 expect(eligible(lots.map(l=>l.ingredientId===ids.decoction?{...l,remainingQty:19}:l))).toBe(false);
 expect(filterCoffeeHasStock(p.afterProduct,ingredients,recipes,lots,[],[],now)).toBe(false);
});

it('normalizes proportional yield for a valid measured non-round powder amount',()=>{
 const p=planInitialFilterCoffeeRelease(fixture(),{...input,powderGrams:33,waterMl:165,actualYieldMl:99},actor,now);
 expect(p.production.plannedQtyBase).toBe(105.6);
 expect(p.outputLot.remainingQty).toBe(99);
 expect(p.rawChanges.map(c=>[c.before.ingredientId,c.before.remainingQty-c.after.remainingQty])).toEqual([[ids.powder,33],[ids.water,165]]);
});

it('reserves a prepared unpaid order and bills it once before website publication',()=>{
 const s=fixture(),{allOutputRemaining:_,...base}=input as import('./filterCoffeeRelease').UnusedCoffeeReleaseInput;
 const p=planInitialFilterCoffeeRelease(s,{...base,powderGrams:100,waterMl:500,actualYieldMl:320,remainingDecoctionMl:260,preparedUnbilledCups:3,allOutputAccountedFor:true},actor,now);
 expect(p.outputLot.remainingQty).toBe(320);
 expect(p.production).toMatchObject({pendingPreparedCoffeeCups:3,measuredBulkMl:260});
 const ingredients=[...s.ingredients,p.ingredient],recipes=[p.batchRecipe,p.drinkRecipe];
 const lots=[...s.lots.map(l=>p.rawChanges.find(c=>c.before.id===l.id)?.after??l),p.outputLot];
 expect(filterCoffeeHasStock(p.afterProduct,ingredients,recipes,lots,[p.production],[p.journal],now)).toBe(false);
 const cashier={uid:'cashier',role:'CASHIER' as const,branchId:branch,name:'Cashier'};
 const shift:Shift={id:'shift',branchId:branch,cashierUid:cashier.uid,cashierName:cashier.name,deviceId:'fixture',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:at};
 const order={txId:'pending',shiftId:'shift',orderType:'DINE_IN' as const,lines:[{productId:ids.product,qty:3,modifierIds:[]}],discountPercent:0,payments:[{method:'CASH' as const,amountPaise:6000}]};
 const args={input:order,actor:cashier,shift,products:[p.afterProduct],recipes,ingredients,batches:lots,finishedStockPresent:false,production:[p.production],productionJournals:[p.journal],billNumber:'TEST',day:'2026-12-29',now};
 expect(()=>planSharedCheckout({...args,input:{...order,lines:[{productId:ids.product,qty:1,modifierIds:[]}],payments:[{method:'CASH',amountPaise:2000}]}})).toThrow(/existing 3-cup/);
 const sale=planSharedCheckout(args);
 expect(sale.movements.map(m=>[m.ingredientId,m.qtyDeltaBase])).toEqual([[ids.decoction,-60],[ids.milk,-210],[ids.sugar,-15]]);
 expect(sale.batches.find(l=>l.ingredientId===ids.decoction)?.remainingQty).toBe(260);
 expect(sale.batches.find(l=>l.ingredientId===ids.powder)?.remainingQty).toBe(400);
 expect(filterCoffeeHasStock(p.afterProduct,ingredients,recipes,sale.batches,[p.production],[p.journal],now)).toBe(true);
 expect(planSharedCheckout({...args,batches:sale.batches,input:{...order,txId:'next',lines:[{productId:ids.product,qty:1,modifierIds:[]}],payments:[{method:'CASH',amountPaise:2000}]}}).batches.find(l=>l.ingredientId===ids.decoction)?.remainingQty).toBe(240);
});

it('permits only the confirmed overnight 100 g batch within 24 hours and retains original expiry',()=>{
 const {allOutputRemaining:_,...base}=input as import('./filterCoffeeRelease').UnusedCoffeeReleaseInput;
 const overnight={...base,powderGrams:100,waterMl:500,actualYieldMl:320,remainingDecoctionMl:260,preparedUnbilledCups:3,allOutputAccountedFor:true as const};
 const next='2026-12-30T02:30:00.000Z';
 const p=planInitialFilterCoffeeRelease(fixture(),overnight,actor,next);
 expect(p.outputLot.receivedAt).toBe(at);
 expect(p.outputLot.expiresAt).toBe('2026-12-31T13:30:00.000Z');
 expect(p.production.measuredBulkMl).toBe(260);
 expect(()=>planInitialFilterCoffeeRelease(fixture(),input,actor,next)).toThrow();
 expect(()=>planInitialFilterCoffeeRelease(fixture(),{...overnight,preparedUnbilledCups:2,remainingDecoctionMl:280},actor,next)).toThrow();
 expect(()=>planInitialFilterCoffeeRelease(fixture(),overnight,actor,'2026-12-30T13:30:00.001Z')).toThrow();
});
