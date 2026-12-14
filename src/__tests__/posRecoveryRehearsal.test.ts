import {describe,it,expect,vi} from 'vitest';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import type {Ingredient,Product,Recipe,PurchaseBatch,Shift} from '../types/domain';
import {fiveRecoveryPrices} from '../services/productCatalogue';
import {PosCatalogueRecoveryRepository,PosRecoveryRehearsalRepository,validateRecoveryBom} from '../services/posRecoveryRehearsalRepository';
import {planSharedCheckout} from '../engines/sharedCheckoutEngine';
import type {CheckoutInput} from '../engines/sharedCheckoutEngine';
import {checkoutQuoteFingerprint} from '../engines/checkoutQuote';
import {resolveDormantGstPolicy} from '../engines/checkoutGstPolicy';
import {buildReceiptPdfDocument,formatWhatsAppReceiptText} from '../engines/posEngine';
import {PosSharedCheckoutRepository} from '../services/posSharedCheckoutRepository';
import {recoverOfflineCheckout} from '../services/sharedOfflineCheckout';
import type {OfflineCheckoutCommand} from '../services/sharedOfflineCheckout';
const branchId='branch_valayapatty';
const ingredient:Ingredient={id:'fixture_raw',name:'Synthetic ingredient',tamilName:'',unit:'g',defaultClassification:'RAW_MATERIAL',category:'fixture',perishable:false,reorderLevel:0,safetyStock:0,active:true};
const products:Product[]=Object.entries(fiveRecoveryPrices).map(([name,pricePaise],i)=>({
 id:'fixture_p'+i,sku:'FIX-'+i,barcode:'',name,tamilName:'',category:'Fixture',pricePaise,taxRatePercent:0,taxInclusive:true,recipeId:'fixture_r'+i,productType:'RECIPE',packagingCostPaise:0,description:'Synthetic emulator fixture only',allergens:[],isVeg:true,available:false,department:'BEVERAGE',modifiers:[]
}));
const recipes:Recipe[]=products.map(p=>({id:p.recipeId!,productId:p.id,name:p.name,targetType:'FINISHED_PRODUCT',version:1,yieldPortions:1,approved:false,packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:ingredient.id,qtyPerBatch:2,unit:'g',prepLossPercent:0,cookLossPercent:0}]}));
describe('five product complete BOM validation',()=>{
 it('requires explicit ingredients and valid units, quantities, costs and identity',()=>{
  expect(validateRecoveryBom(recipes,products,[ingredient])).toEqual(recipes);
  for(const changes of [
   {ingredients:[]},{approved:true},{energyAllocationPaise:undefined},{productId:'other'},
   {ingredients:[{...recipes[0].ingredients[0],qtyPerBatch:0}]},
   {ingredients:[{...recipes[0].ingredients[0],unit:'unknown'}]},
   {ingredients:[{...recipes[0].ingredients[0],unit:'ml'}]},
   {ingredients:[{...recipes[0].ingredients[0],ingredientId:'missing'}]},
  ])expect(()=>validateRecoveryBom([{...recipes[0],...changes},...recipes.slice(1)],products,[ingredient])).toThrow();
  expect(()=>validateRecoveryBom(recipes,products,[{...ingredient,active:false}])).toThrow();
 });
 it('validates packaging against the active material master and supported channels',()=>{
  const material:Ingredient={...ingredient,id:'fixture_cup',unit:'nos',defaultClassification:'PACKAGING'};
  const cup={ingredientId:material.id,qtyPerBatch:1,unit:'nos',prepLossPercent:0,cookLossPercent:0,lineType:'PACKAGING'};
  const input=[{...recipes[0],orderTypePackaging:{TAKEAWAY:[cup]}},...recipes.slice(1)];
  expect(validateRecoveryBom(input,products,[ingredient,material])).toEqual(input);
  expect(()=>validateRecoveryBom(input,products,[ingredient,{...material,active:false}])).toThrow();
  expect(()=>validateRecoveryBom([{...input[0],orderTypePackaging:{TAKEAWAY:[cup,cup]}},...input.slice(1)],products,[ingredient,material])).toThrow();
 });
});
const recoveryEmulator=process.env.FIRESTORE_EMULATOR_HOST;
if(recoveryEmulator!==undefined&&(!/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(recoveryEmulator)||process.env.NODE_ENV==='production')){
 throw new Error('Recovery integration tests require a local demo Firestore emulator.');
}
// Each test performs multiple Firestore RPCs; the catalogue test also exercises
// concurrent transactions and automatic conflict retries. Keep a bounded,
// test-specific deadline rather than relaxing the global Vitest timeout.
const recoveryIntegrationTimeoutMs=30_000;
async function withRecoveryFixture(run:(fixture:{
 app:ReturnType<typeof initializeApp>;
 db:ReturnType<typeof getFirestore>;
 owner:{uid:string;role:string;branchId:string};
 suffix:string;
})=>Promise<void>){
 const suffix=crypto.randomUUID().slice(0,8),app=initializeApp({projectId:'demo-pos-recovery-'+suffix},'recovery-'+suffix),db=getFirestore(app);
 const owner={uid:'fixture-owner',role:'OWNER',branchId};
 try{
  const batch=db.batch();
  batch.set(db.collection('users').doc(owner.uid),{...owner,active:true});
  batch.set(db.collection('branches').doc(branchId),{active:true});
  batch.set(db.collection('admins').doc(owner.uid),{active:true});
  batch.set(db.collection('ingredients').doc(ingredient.id),ingredient);
  await batch.commit();
  await run({app,db,owner,suffix});
 }finally{await deleteApp(app);}
}
describe.skipIf(!recoveryEmulator)('atomic inactive catalogue/BOM rehearsal',()=>{
 it('requires owner for GST policy changes and preserves policy history',async()=>{
  await withRecoveryFixture(async({db,owner})=>{
   const gst=new PosSharedCheckoutRepository(db),settings=db.doc('posInventory/'+branchId+'/settings/gst');
   const request={mode:'DORMANT',registration:'UNREGISTERED',reviewReference:'synthetic-review',validThrough:'2099-12-31'};
   await expect(gst.setGstMode({...owner,role:'CASHIER',name:'Fixture'},request)).rejects.toThrow();
   await expect(gst.setGstMode({...owner,role:'OWNER',name:'Fixture'},{...request,registration:'COMPOSITION'})).rejects.toThrow();
   expect((await settings.get()).exists).toBe(false);
   const response=await gst.setGstMode({...owner,role:'OWNER',name:'Fixture'},request);
   expect((await settings.get()).data()).toMatchObject({...request,revision:response.revision,changedByUid:owner.uid});
   await gst.setGstMode({...owner,role:'OWNER',name:'Fixture'},{mode:'STANDARD'});
   expect((await settings.get()).data()?.mode).toBe('STANDARD');
   expect((await settings.collection('history').get()).size).toBe(2);
  });
 },recoveryIntegrationTimeoutMs);
 it('requires owner, persists all five full BOMs, acknowledges exact replay and never creates stock',async()=>{
  await withRecoveryFixture(async({app,db,owner,suffix})=>{
   const repo=new PosRecoveryRehearsalRepository(app);
   const recovery=new PosCatalogueRecoveryRepository(db);
   await expect(recovery.readStoredBatch(owner)).resolves.toEqual({status:'EMPTY',rows:[]});
   await expect(recovery.readStoredBatch({...owner,role:'CASHIER'})).rejects.toMatchObject({status:403});
   await expect(repo.createInactiveBatch({...owner,role:'CASHIER'},{products,recipes})).rejects.toThrow();
   await expect(repo.createInactiveBatch(owner,{products,recipes:[{...recipes[0],ingredients:[]},...recipes.slice(1)]})).rejects.toThrow();
   await expect(new PosCatalogueRecoveryRepository(db).createInactiveBatch(owner,{products,recipes},{preview:true})).resolves.toMatchObject({recipeCount:5});
   expect((await db.collection('products').get()).size).toBe(0);
   expect((await db.collection('bomRecipes').get()).size).toBe(0);
   const results=await Promise.all([repo.createInactiveBatch(owner,{products,recipes}),new PosRecoveryRehearsalRepository(app).createInactiveBatch(owner,{products,recipes})]);
   expect(results.map(r=>r.alreadyImported).sort()).toEqual([false,true]);
   expect((await db.collection('products').get()).size).toBe(5);
   expect((await db.collection('products').get()).docs.every(d=>d.data().available===false)).toBe(true);
   const readback=await db.collection('bomRecipes').get();
   expect(readback.size).toBe(5);
   for(const d of readback.docs)expect(d.data()).toEqual(recipes.find(r=>r.id===d.id));
   const restarted=initializeApp({projectId:app.options.projectId},'recovery-restart-'+suffix);
   try {
    const stored=await new PosCatalogueRecoveryRepository(getFirestore(restarted)).readStoredBatch(owner);
    expect(stored.status).toBe('STORED');
    expect(stored.rows).toHaveLength(5);
    expect(stored.rows).toEqual(expect.arrayContaining(products.map(product=>({
     id:product.id,name:product.name,pricePaise:product.pricePaise,available:false,recipeId:product.recipeId,
     recipeVersion:1,approved:false,ingredientLineCount:1,
    }))));
   } finally { await deleteApp(restarted); }
   await expect(new PosRecoveryRehearsalRepository(app).createInactiveBatch(owner,{products,recipes})).resolves.toMatchObject({alreadyImported:true});
   await expect(repo.createInactiveBatch(owner,{products,recipes:[{...recipes[0],yieldPortions:2},...recipes.slice(1)]})).rejects.toMatchObject({status:409});
   expect((await db.collection('posInventory').doc(branchId).collection('lots').get()).empty).toBe(true);
   expect((await db.collection('ingredients').get()).size).toBe(1);
  });
 },recoveryIntegrationTimeoutMs);
});

describe.skipIf(!recoveryEmulator)('owner review of stored inactive BOMs',()=>{
 it('requires exact stored drafts and records one approval without activating products or creating stock',async()=>{
  await withRecoveryFixture(async({db,owner})=>{
   const recovery=new PosCatalogueRecoveryRepository(db),batch={products,recipes},review={approvalReference:'synthetic-reviewed-sop'};
   const evidence=db.collection('catalogueRecoveryApprovals').doc(branchId);
   await expect(recovery.createInactiveBatch(owner,batch,review)).rejects.toMatchObject({status:409});
   await recovery.createInactiveBatch(owner,batch);
   await expect(recovery.createInactiveBatch({...owner,role:'CASHIER'},batch,review)).rejects.toMatchObject({status:403});
   await expect(recovery.createInactiveBatch(owner,batch,{approvalReference:''})).rejects.toMatchObject({status:422});
   await expect(recovery.createInactiveBatch(owner,{products,recipes:[{...recipes[0],yieldPortions:2},...recipes.slice(1)]},review)).rejects.toMatchObject({status:409});
   expect((await evidence.get()).exists).toBe(false);
   const approved=await recovery.createInactiveBatch(owner,batch,review);
   expect(approved).toMatchObject({bomApproved:true,alreadyApproved:false,activationAllowed:false,productionClearance:false});
   const saved=(await evidence.get()).data();
   expect(saved).toMatchObject({approvedByUid:owner.uid,reviewReference:review.approvalReference,branchId});
   expect((await db.collection('bomRecipes').get()).docs.every(d=>d.data().approved===true)).toBe(true);
   expect((await db.collection('products').get()).docs.every(d=>d.data().available===false)).toBe(true);
   expect((await db.collection('posInventory').doc(branchId).collection('lots').get()).empty).toBe(true);
   await expect(recovery.createInactiveBatch(owner,batch,review)).resolves.toMatchObject({bomApproved:true,alreadyApproved:true});
   await expect(recovery.createInactiveBatch(owner,batch,{approvalReference:'different-review'})).rejects.toMatchObject({status:409});
   expect((await evidence.get()).data()).toEqual(saved);
   expect((await recovery.readStoredBatch(owner)).rows.every(r=>r.approved===true&&!r.available)).toBe(true);
  });
 },recoveryIntegrationTimeoutMs);
});

describe('five-product dependency and checkout acceptance (synthetic only)',()=>{
 it('requires a complete approved stored semi-finished recipe and rejects header-only or ambiguous links',()=>{
  const semi:Ingredient={...ingredient,id:'fixture_decoction',unit:'ml',defaultClassification:'SEMI_FINISHED',semiFinishedRecipeId:'fixture_decoction_recipe'};
  const sub:Recipe={id:'fixture_decoction_recipe',productId:semi.id,targetType:'SEMI_FINISHED',semiFinishedIngredientId:semi.id,version:1,approved:true,yieldPortions:1,expectedYieldQty:100,batchSizeUnit:'ml',packagingCostPaise:0,energyAllocationPaise:0,ingredients:[{ingredientId:ingredient.id,qtyPerBatch:10,unit:'g',prepLossPercent:0,cookLossPercent:0}]};
  const input:Recipe[]=[{...recipes[0],ingredients:[{ingredientId:semi.id,qtyPerBatch:20,unit:'ml',prepLossPercent:0,cookLossPercent:0,lineType:'SEMI_FINISHED',semiFinishedRecipeId:sub.id}]},...recipes.slice(1)];
  expect(validateRecoveryBom(input,products,[ingredient,semi],[sub])).toEqual(input);
  for(const bad of [[],[{...sub,approved:false}],[{...sub,ingredients:[]}],[sub,{...sub,id:'other'}]])expect(()=>validateRecoveryBom(input,products,[ingredient,semi],bad)).toThrow();
 });
 it('keeps recovery rows non-billable, then tests five synthetic approved rows through FIFO, journals and stale quote replay',async()=>{
  const now='2026-12-14T00:00:00Z',day='2026-12-14';
  const actor={uid:'fixture-cashier',role:'CASHIER' as const,branchId,name:'Fixture'};
  const shift:Shift={id:'fixture-shift',branchId,cashierUid:actor.uid,cashierName:actor.name,deviceId:'fixture',status:'OPEN',openingCashPaise:0,openingPettyCashPaise:0,openedAt:now};
  const lot:PurchaseBatch={id:'fixture-lot',branchId,ingredientId:ingredient.id,supplierId:'fixture-supplier',batchCode:'L1',initialQty:100,remainingQty:100,unitCostPaise:2,originalInvoiceTotalPaise:200,remainingInvoiceValuePaise:200,receivedAt:now,sourceType:'PURCHASE',status:'ACTIVE'};
  const approved=products.map(p=>({...p,available:true}));
  const approvedRecipes=recipes.map(r=>({...r,approved:true}));
  const input:CheckoutInput={txId:'fixture-sale',shiftId:shift.id,orderType:'DINE_IN',lines:products.map(p=>({productId:p.id,qty:1,modifierIds:[]})),discountPercent:0,payments:[{method:'CASH',amountPaise:8500}]};
  input.expectedQuoteFingerprint=checkoutQuoteFingerprint(input,approved);
  const args={input,actor,shift,products:approved,recipes:approvedRecipes,ingredients:[ingredient],batches:[lot],finishedStockPresent:false,billNumber:'FIXTURE-1',day,now};
  expect(()=>planSharedCheckout({...args,products})).toThrow();
  expect(()=>planSharedCheckout({...args,recipes})).toThrow();
  expect(()=>planSharedCheckout({...args,batches:[]})).toThrow();
  const result=planSharedCheckout(args);
  expect(result.sale.totalPaise).toBe(8500);
  expect(result.sale.cogsPaise).toBe(20);
  expect(result.batches[0].remainingQty).toBe(90);
  expect(lot.remainingQty).toBe(100);
  expect(result.journals.every(j=>j.totalDebitPaise===j.totalCreditPaise)).toBe(true);
  const taxable=approved.map(p=>({...p,taxRatePercent:5,taxInclusive:true}));
  const standardInput={...input,expectedQuoteFingerprint:checkoutQuoteFingerprint(input,taxable)};
  const standard=planSharedCheckout({...args,products:taxable,input:standardInput});
  const evidence={mode:'DORMANT',registration:'UNREGISTERED',reviewReference:'synthetic-review',validThrough:day,revision:'test-policy'};
  expect(()=>resolveDormantGstPolicy({...evidence,registration:'COMPOSITION'},day)).toThrow();
  expect(()=>resolveDormantGstPolicy(evidence,'2026-12-15')).toThrow();
  expect(()=>resolveDormantGstPolicy({...evidence,validThrough:'2026-02-30'},day)).toThrow();
  const policy=resolveDormantGstPolicy(evidence,day)!;
  expect(()=>planSharedCheckout({...args,products:taxable,input:standardInput,gstPolicy:policy})).toThrow('price snapshot changed');
  const dormantInput={...input,expectedQuoteFingerprint:checkoutQuoteFingerprint(input,taxable,policy.revision)};
  const dormant=planSharedCheckout({...args,products:taxable,input:dormantInput,gstPolicy:policy});
  expect(()=>planSharedCheckout({...args,products:taxable,input:dormantInput})).toThrow('price snapshot changed');
  expect(dormant.sale).toMatchObject({taxPaise:0,totalPaise:8500,gstTreatment:{mode:'DORMANT_UNREGISTERED',policyRevision:'test-policy'}});
  expect(taxable.every(product=>product.taxRatePercent===5)).toBe(true);
  expect(dormant.journals.every(j=>j.totalDebitPaise===j.totalCreditPaise)).toBe(true);
  expect(formatWhatsAppReceiptText(standard.sale,'en')).toContain('Tax:');
  expect(formatWhatsAppReceiptText(dormant.sale,'en')).not.toContain('Tax:');
  expect(buildReceiptPdfDocument(standard.sale).output()).toContain('(GST:)');
  expect(buildReceiptPdfDocument(dormant.sale).output()).not.toContain('(GST:)');
  const scope={uid:actor.uid,branchId,shiftId:shift.id};
  const command:OfflineCheckoutCommand={version:1,scope,input,createdAt:now};
  const store={put:vi.fn(async()=>{}),get:vi.fn(async()=>command),acknowledge:vi.fn(async()=>{})};
  const changed=approved.map((p,i)=>i===0?{...p,pricePaise:p.pricePaise+100}:p);
  const transport={reconcile:vi.fn(async()=>({status:'UNACKNOWLEDGED' as const})),replay:vi.fn(async()=>{planSharedCheckout({...args,products:changed});return {status:'ACKNOWLEDGED' as const,saleId:input.txId,billNumber:'FIXTURE-1'};})};
  expect(await recoverOfflineCheckout(store,transport,input.txId,scope)).toEqual({status:'REVIEW_REQUIRED'});
  await expect(recoverOfflineCheckout(store,transport,input.txId,scope,true)).rejects.toThrow();
  expect(store.acknowledge).not.toHaveBeenCalled();
  expect(command.input.expectedQuoteFingerprint).toBe(input.expectedQuoteFingerprint);
 });
});
