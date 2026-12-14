import {describe,it,expect} from 'vitest';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import type {Ingredient,Product,Recipe,RecipeIngredientLine,Shift,Supplier,PurchaseBatch} from '../types/domain';
import {PosMasterBootstrapRehearsal} from '../services/posMasterBootstrapRehearsal';
import {PosCatalogueRecoveryRepository} from '../services/posRecoveryRehearsalRepository';
import {type OpeningStockEvidence} from '../services/posOpeningStockReview';
import {PosSharedCheckoutRepository} from '../services/posSharedCheckoutRepository';
import {PosOpeningStockRehearsal} from '../services/posOpeningStockRehearsal';
import type {InventoryBaselineManifest} from '../services/posInventoryBaseline';
import {planFirstSemiFinishedReview} from '../services/posFirstSemiFinishedReview';
import {checkoutQuoteFingerprint} from '../engines/checkoutQuote';
import {planSharedCheckout,type CheckoutInput} from '../engines/sharedCheckoutEngine';
import {reconcileInventoryBaseline,assertInventoryBaseline} from '../services/posInventoryBaseline';
import {recoverOfflineCheckout,type OfflineCheckoutCommand} from '../services/sharedOfflineCheckout';
import {istDateKey} from '../utils/navigation';

// Synthetic values and identities for the demo emulator, never production seeds.
const branchId='branch_valayapatty';
const line=(ingredientId:string,qtyPerBatch:number,unit:'g'|'ml'|'nos',semiFinishedRecipeId?:string):RecipeIngredientLine=>({ingredientId,qtyPerBatch,unit,prepLossPercent:0,cookLossPercent:0,...(semiFinishedRecipeId?{lineType:'SEMI_FINISHED',semiFinishedRecipeId}:{lineType:'INGREDIENT'})});
function scenario(now:string){
 const day=istDateKey(now),owner={uid:'fixture-owner',role:'OWNER' as const,branchId,name:'Owner'},cashier={uid:'fixture-cashier',role:'CASHIER' as const,branchId,name:'Cashier'};
 const raw=(id:string,unit:'g'|'ml'|'nos',perishable=false):Ingredient=>({id,name:'Fixture '+id,tamilName:'',unit,storageUnit:unit,consumptionUnit:unit,storageToConsumptionFactor:1,purchaseUnit:unit==='g'?'kg':unit==='ml'?'l':'pkt',purchaseToStorageFactor:unit==='nos'?100:1000,purchasePricePaise:unit==='nos'?7000:10000,pricePerStorageUnitPaise:unit==='nos'?70:10,defaultClassification:unit==='nos'?'PACKAGING':'RAW_MATERIAL',active:true,category:'fixture',perishable,reorderLevel:0,safetyStock:0});
 const semi=(id:string):Ingredient=>({id,name:'Fixture '+id,tamilName:'',unit:'ml',storageUnit:'ml',consumptionUnit:'ml',storageToConsumptionFactor:1,defaultClassification:'SEMI_FINISHED',semiFinishedRecipeId:'recipe-'+id,active:true,category:'fixture',perishable:true,reorderLevel:0,safetyStock:0});
 const ingredients=[raw('milk','ml',true),raw('coffee','g'),raw('tea','g'),raw('sugar','g'),raw('jaggery','g'),raw('water','ml'),raw('cup','nos'),semi('decoction'),semi('karupatti')];
 const sub=(id:string,ingredients:RecipeIngredientLine[]):Recipe=>({id:'recipe-'+id,productId:id,name:'Fixture '+id,targetType:'SEMI_FINISHED',semiFinishedIngredientId:id,version:1,yieldPortions:1,batchSizeQty:1000,batchSizeUnit:'ml',expectedYieldQty:1000,actualYieldAvgQty:1000,approved:true,packagingCostPaise:0,energyAllocationPaise:0,ingredients});
 const semiFinishedRecipes=[sub('decoction',[line('coffee',150,'g'),line('water',1000,'ml')]),sub('karupatti',[line('jaggery',250,'g'),line('water',500,'ml')])];
 const products:Product[]=[['Filter Coffee',2000],['Karupatti Coffee',2500],['Black Coffee',1500],['Black Tea',1000],['Milk Tea',1500]].map(([name,price],i)=>({id:'p'+i,sku:'FIX-'+i,barcode:'',name:String(name),tamilName:'',category:'fixture',pricePaise:Number(price),taxRatePercent:0,taxInclusive:true,productType:'RECIPE',recipeId:'r'+i,packagingCostPaise:70,description:'Synthetic fixture',allergens:[],isVeg:true,available:false,department:'BEVERAGE',modifiers:[]}));
 const dec=(n:number)=>line('decoction',n,'ml','recipe-decoction');
 const formulas=[[line('milk',70,'ml'),dec(20),line('sugar',5,'g')],[line('milk',50,'ml'),dec(20),line('karupatti',20,'ml','recipe-karupatti')],[dec(30)],[line('tea',3,'g'),line('water',100,'ml'),line('sugar',4,'g')],[line('milk',50,'ml'),line('water',50,'ml'),line('tea',3,'g'),line('sugar',5,'g')]];
 const recipes:Recipe[]=products.map((p,i)=>({id:p.recipeId!,productId:p.id,name:p.name,targetType:'FINISHED_PRODUCT',version:1,yieldPortions:1,approved:false,packagingCostPaise:70,energyAllocationPaise:50,ingredients:formulas[i],orderTypePackaging:{TAKEAWAY:[{...line('cup',1,'nos'),lineType:'PACKAGING'}],DINE_IN:[]}}));
 const master={ingredients,semiFinishedRecipes,products,recipes,reviewReference:'synthetic-review'};
 const supplier:Supplier={id:'fixture-supplier',name:'Synthetic supplier',active:true,phone:'',gstin:'',creditDays:0,qualityRating:0,onTimePercent:0,outstandingPaise:0};
 const direct=ingredients.slice(0,7),lots=direct.map(i=>({id:'lot-'+i.id,ingredientId:i.id,supplierId:supplier.id,batchCode:'B-'+i.id,storageUnit:i.unit,countedQty:i.id==='water'?3000:i.id==='cup'?100:1000,capitalizedValuePaise:(i.id==='water'?3000:i.id==='cup'?100:1000)*i.pricePerStorageUnitPaise!,valuationReference:'synthetic-'+i.id,receivedAt:now,...(i.perishable?{expiryDate:day}:{})}));
 const opening:OpeningStockEvidence={branchId,businessDay:day,countedAt:now,sourceRevision:'synthetic-count',preparedBy:'fixture-counter',counts:lots.map(l=>({ingredientId:l.ingredientId,storageUnit:l.storageUnit,countedQty:l.countedQty,countReference:'fixture-count-'+l.ingredientId})),lots,expectedValuePaise:lots.reduce((s,l)=>s+l.capitalizedValuePaise,0)};
 const commands=semiFinishedRecipes.map((r,i)=>({id:'make'+i,input:{recipeId:r.id,expectedRecipeVersion:1,plannedQty:1000,actualQty:1000,expiryDate:day,notes:'Synthetic manufacturing'}}));
 const shift:Shift={id:'fixture-shift',branchId,cashierUid:cashier.uid,cashierName:cashier.name,deviceId:'fixture',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:now};
 const available=products.map(p=>({...p,available:true})),approved=recipes.map(r=>({...r,approved:true}));
 const checkout:CheckoutInput={txId:'fixture-checkout',shiftId:shift.id,orderType:'TAKEAWAY',lines:available.map(p=>({productId:p.id,qty:1,modifierIds:[]})),discountPercent:0,payments:[{method:'CASH',amountPaise:4000},{method:'UPI',amountPaise:4500}]};
 return {now,day,owner,cashier,master,opening,suppliers:[supplier],commands,shift,available,approved,checkout};
}
const quantities=(batches:PurchaseBatch[])=>Object.fromEntries(batches.map(l=>[l.ingredientId,l.remainingQty]));
const expected={milk:830,coffee:850,tea:994,sugar:986,jaggery:750,water:1350,cup:95,decoction:930,karupatti:980};
describe('five beverage recovery end-to-end review',()=>{
 it('preserves confirmed beverage quantities and energy allocation in the synthetic fixture',()=>{
  const s=scenario('2026-12-01T00:00:00.000Z');
  const black=s.master.recipes.find(r=>r.productId===s.master.products.find(p=>p.name==='Black Coffee')?.id)!;
  const milk=s.master.recipes.find(r=>r.productId===s.master.products.find(p=>p.name==='Milk Tea')?.id)!;
  expect(black.ingredients).toHaveLength(1);
  expect(black.ingredients[0]).toMatchObject({ingredientId:'decoction',qtyPerBatch:30,unit:'ml'});
  expect(milk.ingredients.find(l=>l.ingredientId==='sugar')).toMatchObject({qtyPerBatch:5,unit:'g'});
  expect(s.master.recipes.every(r=>r.energyAllocationPaise===50)).toBe(true);
 });
 it('reuses verified manufacturing and checkout planners and deducts all nine material balances exactly once',()=>{
  const s=scenario('2026-12-01T00:00:00.000Z');
  const p=planFirstSemiFinishedReview({master:s.master,opening:s.opening,suppliers:s.suppliers,actor:s.owner,commands:s.commands,now:s.now});
  const gstPolicy={mode:'DORMANT' as const,registration:'UNREGISTERED' as const,reviewReference:'synthetic-gst-review',validThrough:s.day,revision:'fixture-gst'};
  const input={...s.checkout,expectedQuoteFingerprint:checkoutQuoteFingerprint(s.checkout,s.available,gstPolicy.revision)};
  const args={input,actor:s.cashier,shift:s.shift,products:s.available,recipes:[...s.master.semiFinishedRecipes,...s.approved],ingredients:s.master.ingredients,batches:p.batches,finishedStockPresent:false,production:p.production,productionJournals:p.journals,gstPolicy,billNumber:'FIX-1',day:s.day,now:s.now};
  const sale=planSharedCheckout(args);
  expect(sale.sale).toMatchObject({totalPaise:8500,taxPaise:0,gstTreatment:{mode:'DORMANT_UNREGISTERED',policyRevision:'fixture-gst'}});
  expect(quantities(sale.batches)).toEqual(expected);
  expect(sale.journals.every(j=>j.totalDebitPaise===j.totalCreditPaise)).toBe(true);
  expect(p.closing.valuePaise-reconcileInventoryBaseline(branchId,s.master.ingredients,sale.batches).valuePaise).toBe(sale.sale.cogsPaise);
  expect(()=>planSharedCheckout({...args,products:s.master.products})).toThrow();
  expect(()=>planSharedCheckout({...args,production:[]})).toThrow();
  expect(()=>planSharedCheckout({...args,batches:p.batches.map(l=>l.ingredientId==='cup'?{...l,remainingQty:0,remainingInvoiceValuePaise:0}:l)})).toThrow();
  expect(()=>planSharedCheckout({...args,input:{...input,payments:[{method:'CASH',amountPaise:8499}]}})).toThrow();
 });
});
const emulator=process.env.FIRESTORE_EMULATOR_HOST;
if(emulator!==undefined&&(!/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(emulator)||process.env.NODE_ENV==='production'))throw Error('Local demo emulator required.');
describe.skipIf(!emulator)('five beverage durable recovery rehearsal',()=>{
 it('persists an isolated opening baseline, manufactures, approves, replays checkout and reconciles after repository restart',async()=>{
  const s=scenario(new Date().toISOString()),suffix=crypto.randomUUID().slice(0,8),app=initializeApp({projectId:'demo-pos-five-'+suffix},'five-'+suffix),db=getFirestore(app);
  try{
   const seed=db.batch();
   const counter={uid:'fixture-counter',role:'INVENTORY_MANAGER' as const,branchId};
   for(const a of [s.owner,s.cashier,counter])seed.set(db.collection('users').doc(a.uid),{...a,active:true});
   seed.set(db.collection('admins').doc(s.owner.uid),{active:true});
   seed.set(db.collection('branches').doc(branchId),{active:true});
   seed.set(db.collection('shifts').doc(s.shift.id),s.shift);
   seed.set(db.collection('posProcurement').doc(branchId),{suppliers:s.suppliers,orders:[],revision:0});
   await seed.commit();
   await new PosMasterBootstrapRehearsal(app).initialize(s.owner,s.master);
   const cat=new PosCatalogueRecoveryRepository(db),payload={products:s.master.products,recipes:s.master.recipes};
   await cat.createInactiveBatch(s.owner,payload);
   await cat.createInactiveBatch(s.owner,payload,{approvalReference:'synthetic-bom-review'});
   const root=db.collection('posInventory').doc(branchId),opening=new PosOpeningStockRehearsal(app);
   const funding={kind:'OWNER_CAPITAL' as const,reference:'synthetic-capital'};
   await expect(opening.submit(s.owner,s.opening,funding)).rejects.toThrow();
   const submitted=await opening.submit(counter,s.opening,funding);
   expect(submitted.state).toBe('SUBMITTED');
   expect((await root.get()).exists).toBe(false);
   await expect(opening.approveAndPost(counter,submitted.hash,'synthetic-review')).rejects.toThrow();
   await expect(opening.approveAndPost(s.owner,'0'.repeat(64),'synthetic-review')).rejects.toThrow();
   const posted=await Promise.all([opening.approveAndPost(s.owner,submitted.hash,'synthetic-review'),new PosOpeningStockRehearsal(app).approveAndPost(s.owner,submitted.hash,'synthetic-review')]);
   expect(posted.filter(x=>x.alreadyPosted)).toHaveLength(1);
   expect((await root.collection('lots').get()).size).toBe(7);
   expect((await root.collection('movements').get()).size).toBe(7);
   expect((await root.collection('journals').doc('je_opening_inventory').get()).data()?.totalDebitPaise).toBe(s.opening.expectedValuePaise);
   // Product activation remains a synthetic test fixture, not a live action.
   const activation=db.batch();
   for(const p of s.available)activation.update(db.collection('products').doc(p.id),{available:true});
   await activation.commit();
   const shared=new PosSharedCheckoutRepository(db);
   for(const c of s.commands){
    const result=await shared.produce(s.owner,c.id,c.input);
    expect(result.deduplicated).toBe(false);
    expect((await shared.produce(s.owner,c.id,c.input)).deduplicated).toBe(true);
   }
   const gst=await shared.setGstMode(s.owner,{mode:'DORMANT',registration:'UNREGISTERED',reviewReference:'synthetic-gst-review',validThrough:s.day});
   const input={...s.checkout,expectedQuoteFingerprint:checkoutQuoteFingerprint(s.checkout,s.available,gst.revision)};
   const scope={uid:s.cashier.uid,branchId,shiftId:s.shift.id};
   const command:OfflineCheckoutCommand={version:1,scope,input,createdAt:s.now};
   let acknowledged=0;
   const store={put:async()=>{},get:async()=>command,acknowledge:async()=>{acknowledged++;}};
   const restarted=new PosSharedCheckoutRepository(db);
   const transport={reconcile:()=>restarted.reconcileCheckout(s.cashier,input),replay:()=>restarted.replayCheckout(s.cashier,input)};
   expect(await recoverOfflineCheckout(store,transport,input.txId,scope)).toEqual({status:'REVIEW_REQUIRED'});
   expect(acknowledged).toBe(0);
   const recovered=await recoverOfflineCheckout(store,transport,input.txId,scope,true);
   expect(recovered.status).toBe('ACKNOWLEDGED');
   expect(acknowledged).toBe(1);
   const again=new PosSharedCheckoutRepository(db);
   expect(await again.replayCheckout(s.cashier,input)).toEqual(recovered);
   expect((await root.collection('sales').get()).size).toBe(1);
   expect((await root.collection('checkoutCommands').get()).size).toBe(1);
   expect((await db.collection('productionBatches').get()).size).toBe(2);
   const lots=(await root.collection('lots').get()).docs.map(d=>d.data() as PurchaseBatch);
   expect(quantities(lots)).toEqual(expected);
   assertInventoryBaseline((await root.get()).data() as InventoryBaselineManifest,branchId,s.master.ingredients,lots);
   const sale=(await root.collection('sales').doc(input.txId).get()).data()!;
   expect(sale).toMatchObject({totalPaise:8500,taxPaise:0,gstTreatment:{mode:'DORMANT_UNREGISTERED'}});
   expect((await root.collection('journals').get()).docs.every(d=>d.data().totalDebitPaise===d.data().totalCreditPaise)).toBe(true);
   await expect(again.replayCheckout(s.cashier,{...input,discountPercent:5})).rejects.toThrow();
   await again.submitBlindShiftCount(s.cashier,s.shift.id,4000);
   await expect(again.checkoutContext(s.cashier)).rejects.toThrow('Shift cash count submitted');
   await expect(again.checkout(s.cashier,{...input,txId:'after-count'})).rejects.toThrow('Shift cash count submitted');
   expect(await again.replayCheckout(s.cashier,input)).toEqual(recovered);
   expect((await root.collection('sales').get()).size).toBe(1);
  }finally{await deleteApp(app);}
 },90000);
});
