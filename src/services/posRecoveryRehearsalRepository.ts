import type { App, Firestore, Transaction } from './backendTypes';
const getFirestore = (_app: App, _dbId?: string): Firestore => { throw new Error('Firestore retired (Supabase-only).'); };
import { isDeepStrictEqual } from 'node:util';
import type { Ingredient, Product, Recipe } from '../types/domain';
import { fiveRecoveryPrices, validateFiveProductRecoveryPreview, validateProductCatalogue } from './productCatalogue';
import { convertUnitQty, parseUnitOfMeasure } from '../engines/unitConversionEngine';
import { validateStockedRecipeLine } from '../engines/sharedSemiFinishedStock';

const validId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const only=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const loss=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=90;
const distinct=(v:string[])=>new Set(v).size===v.length;
const branchId='branch_valayapatty';
type Owner={uid:string;role:string;branchId:string};

/** Restricted recovery rehearsal: explicit, unapproved BOMs.
 * Never guesses a conversion, cost, recipe approval, or opening balance.
 * Existing approved semi-finished dependencies and active packaging materials may be referenced.
 */
export function validateRecoveryBom(input:unknown,products:readonly Product[],ingredients:readonly Ingredient[], existingSemi:readonly Recipe[]=[]):Recipe[]{
 if(!Array.isArray(input)||input.length!==products.length||products.length!==5)throw Error('Exactly five complete BOMs required.');
 const recipes=input.map(raw=>{
  if(!obj(raw)||!only(raw,['id','productId','name','targetType','version','yieldPortions','approved','packagingCostPaise','energyAllocationPaise','ingredients','orderTypePackaging','servingSizeLabel','prepInstructions'])||
   !validId(raw.id)||!validId(raw.productId)||typeof raw.name!=='string'||!raw.name.trim()||
   raw.targetType!=='FINISHED_PRODUCT'||raw.version!==1||raw.approved!==false||
   !positive(raw.yieldPortions)||!Number.isSafeInteger(raw.yieldPortions)||
   !money(raw.packagingCostPaise)||!money(raw.energyAllocationPaise)||
   (raw.servingSizeLabel!==undefined&&typeof raw.servingSizeLabel!=='string')||
   (raw.prepInstructions!==undefined&&typeof raw.prepInstructions!=='string')||
   !Array.isArray(raw.ingredients)||raw.ingredients.length===0||raw.ingredients.length>50)throw Error('Complete inactive version-one BOM required.');
  const product=products.find(p=>p.id===raw.productId&&p.recipeId===raw.id);
  if(!product||product.packagingCostPaise!==raw.packagingCostPaise)throw Error('Product/BOM association or packaging mismatch.');
  const validateLine=(line:unknown, packaging:boolean)=>{
   if(!obj(line)||!only(line,['ingredientId','qtyPerBatch','unit','prepLossPercent','cookLossPercent','wastagePercent','lineType','semiFinishedRecipeId'])||
    !validId(line.ingredientId)||!positive(line.qtyPerBatch)||typeof line.unit!=='string'||!parseUnitOfMeasure(line.unit)||
    !loss(line.prepLossPercent)||!loss(line.cookLossPercent)||(line.wastagePercent!==undefined&&!loss(line.wastagePercent)))throw Error('Invalid or unsupported direct BOM line.');
   const ing=ingredients.find(i=>i.id===line.ingredientId&&i.active===true);
   if(!ing||!parseUnitOfMeasure(ing.storageUnit||ing.unit))throw Error('Verified active ingredient required.');
   const typed=line as unknown as Recipe['ingredients'][number];
   if(packaging){
    if(ing.defaultClassification!=='PACKAGING'||ing.semiFinishedRecipeId||line.lineType!=='PACKAGING'||line.semiFinishedRecipeId!==undefined)throw Error('Verified packaging material required.');
    validateStockedRecipeLine(typed,[ing],[]);
   }else if(ing.defaultClassification==='SEMI_FINISHED'){
    if(line.lineType!=='SEMI_FINISHED'||!validId(line.semiFinishedRecipeId)||ing.semiFinishedRecipeId!==line.semiFinishedRecipeId)throw Error('Explicit semi-finished mapping required.');
    const matching=existingSemi.filter(r=>r.targetType==='SEMI_FINISHED'&&r.semiFinishedIngredientId===ing.id&&r.approved===true);
    const r=matching[0];
    if(matching.length!==1||!r||r.id!==line.semiFinishedRecipeId||!Number.isSafeInteger(r.version)||r.version<1||
      !positive(r.yieldPortions)||!positive(r.expectedYieldQty)||!parseUnitOfMeasure(r.batchSizeUnit)||!money(r.packagingCostPaise)||!money(r.energyAllocationPaise)||
      !Array.isArray(r.ingredients)||!r.ingredients.length)throw Error('Complete approved semi-finished BOM required.');
    if(!distinct(r.ingredients.map(l=>l.ingredientId)))throw Error('Duplicate semi-finished input.');
    for(const raw of r.ingredients){
      const source=ingredients.find(i=>i.id===raw.ingredientId&&i.active===true);
      if(!source||source.semiFinishedRecipeId||!['PRIMARY','SECONDARY','RAW_MATERIAL'].includes(String(source.defaultClassification))||
        !parseUnitOfMeasure(source.storageUnit||source.unit)||!parseUnitOfMeasure(raw.unit)||!positive(raw.qtyPerBatch)||
        !loss(raw.prepLossPercent)||!loss(raw.cookLossPercent)||(raw.wastagePercent!==undefined&&!loss(raw.wastagePercent))||
        raw.semiFinishedRecipeId||raw.substitutes?.length||(raw.lineType!==undefined&&raw.lineType!=='INGREDIENT'))throw Error('Unverified semi-finished input.');
      validateStockedRecipeLine(raw,[source],[]);
      if(!positive(convertUnitQty({qty:raw.qtyPerBatch,fromUnit:raw.unit!,toUnit:source.storageUnit||source.unit,ingredient:source})))throw Error('Invalid semi-finished input conversion.');
    }
    validateStockedRecipeLine(typed,[...ingredients],[r]);
   }else{
    if(ing.semiFinishedRecipeId||!['PRIMARY','SECONDARY','RAW_MATERIAL'].includes(String(ing.defaultClassification))||
       line.semiFinishedRecipeId!==undefined||(line.lineType!==undefined&&line.lineType!=='INGREDIENT'))throw Error('Verified direct ingredient required.');
    validateStockedRecipeLine(typed,[ing],[]);
   }
   if(!positive(convertUnitQty({qty:typed.qtyPerBatch,fromUnit:typed.unit!,toUnit:ing.storageUnit||ing.unit,ingredient:ing})))throw Error('Invalid ingredient conversion.');
   return typed;
  };
  const lines=raw.ingredients.map(line=>validateLine(line,false));
  if(!distinct(lines.map(l=>l.ingredientId)))throw Error('Duplicate BOM ingredient.');
  const packaging=raw.orderTypePackaging;
  if(packaging===undefined)return {...raw,ingredients:lines} as unknown as Recipe;
  if(!obj(packaging)||!only(packaging,['DINE_IN','TAKEAWAY']))throw Error('Unsupported packaging channel.');
  const orderTypePackaging=Object.fromEntries(Object.entries(packaging).map(([channel, entries])=>{
   if(!Array.isArray(entries)||entries.length>25)throw Error('Invalid channel packaging.');
   const materials=entries.map(line=>validateLine(line,true));
   if(!distinct(materials.map(line=>line.ingredientId)))throw Error('Duplicate channel packaging.');
   return [channel,materials];
  }));
  return {...raw,ingredients:lines,orderTypePackaging} as unknown as Recipe;
 });
 if(!distinct(recipes.map(r=>r.id))||!distinct(recipes.map(r=>r.productId)))throw Error('Duplicate BOM association.');
 return recipes;
}

export class CatalogueRecoveryError extends Error {
 constructor(public readonly status:403|409|422, message:string){
  super(message);
 }
}

export class PosCatalogueRecoveryRepository {
 constructor(private db:Firestore){}
 private async verifyOwner(tx:Transaction,actor:Owner){
  if(!validId(actor.uid)||actor.role!=='OWNER'||actor.branchId!==branchId)throw new CatalogueRecoveryError(403,'Outlet owner required.');
  const owner=await tx.get(this.db.collection('users').doc(actor.uid));
  const branch=await tx.get(this.db.collection('branches').doc(branchId));
  const admin=await tx.get(this.db.collection('admins').doc(actor.uid));
  const profile=owner.data();
  if(!profile||profile.uid!==actor.uid||profile.role!=='OWNER'||profile.active!==true||profile.branchId!==branchId||branch.data()?.active!==true||!admin.exists)throw new CatalogueRecoveryError(403,'Owner authorization changed.');
 }
 async readStoredBatch(actor:Owner){
  const db=this.db;
  return db.runTransaction(async tx=>{
   await this.verifyOwner(tx,actor);
   const snapshot=await tx.get(db.collection('products').where('name','in',Object.keys(fiveRecoveryPrices)).limit(6));
   if(snapshot.empty)return {status:'EMPTY' as const,rows:[]};
   const products=validateProductCatalogue(snapshot.docs.map(doc=>({id:doc.id,data:doc.data()})));
   if(products.length!==5||new Set(products.map(p=>p.name)).size!==5||
      new Set(products.map(p=>p.recipeId)).size!==5||
      products.some(p=>p.pricePaise!==fiveRecoveryPrices[p.name]||!validId(p.recipeId)))
    throw new CatalogueRecoveryError(409,'Stored recovery rows conflict with the five-product master.');
   const recipes=await tx.getAll(...products.map(p=>db.collection('bomRecipes').doc(p.recipeId!)));
   const rows=products.map((product,index)=>{
    const recipe=recipes[index].data();
    if(!recipe||recipe.id!==product.recipeId||recipe.productId!==product.id||
       recipe.targetType!=='FINISHED_PRODUCT'||!Array.isArray(recipe.ingredients)||!recipe.ingredients.length||
       !Number.isSafeInteger(recipe.version)||recipe.version<1||typeof recipe.approved!=='boolean')
     throw new CatalogueRecoveryError(409,'A stored product is missing its complete BOM.');
    return {id:product.id,name:product.name,pricePaise:product.pricePaise,available:product.available,
     recipeId:product.recipeId,recipeVersion:recipe.version as number,approved:recipe.approved as boolean,
     ingredientLineCount:recipe.ingredients.length};
   });
   return {status:'STORED' as const,rows};
  },{readOnly:true});
 }
 async createInactiveBatch(actor:Owner,input:{products:unknown;recipes:unknown},options:{preview?:boolean; approvalReference?:string}={}){
  const db=this.db;
  const approvalReference=options.approvalReference;
  if(approvalReference!==undefined&&(options.preview||typeof approvalReference!=='string'||! /^[A-Za-z0-9_.\/-]{1,100}$/.test(approvalReference)))throw new CatalogueRecoveryError(422,'Explicit reviewed BOM source reference required.');
  return db.runTransaction(async tx=>{
   await this.verifyOwner(tx,actor);
   const existing=await tx.get(db.collection('products').limit(501));
   const existingRecipes=await tx.get(db.collection('bomRecipes').limit(501));
   const master=await tx.get(db.collection('ingredients').limit(501));
   if(existing.size>500||existingRecipes.size>500||master.size>500)throw new CatalogueRecoveryError(409,'Recovery capacity exceeded.');
   let products:Product[];
   try {
    products=validateFiveProductRecoveryPreview(input.products,[]);
   } catch {
    throw new CatalogueRecoveryError(422,'Invalid five-product recovery batch.');
   }
   if(!products.every(p=>validId(p.id)&&validId(p.recipeId)))throw new CatalogueRecoveryError(422,'Invalid recovery identity.');
   const ingredients=master.docs.flatMap(doc=>{
    const data=doc.data();
    return validId(data.id)&&data.id===doc.id?[data as Ingredient]:[];
   });
   const semi=existingRecipes.docs.filter(d=>d.data().id===d.id&&d.data().targetType==='SEMI_FINISHED').map(d=>d.data() as Recipe);
   let recipes:Recipe[];
   try {
    recipes=validateRecoveryBom(input.recipes,products,ingredients,semi);
   } catch {
    throw new CatalogueRecoveryError(422,'Complete BOMs and verified ingredient dependencies are required.');
   }
   const existingProducts=validateProductCatalogue(existing.docs.map(d=>({id:d.id,data:d.data()})));
   const result={productCount:products.length,recipeCount:recipes.length,activationAllowed:false,productionClearance:false};
   const sameProducts=products.every(p=>isDeepStrictEqual(existingProducts.find(current=>current.id===p.id),p));
   const sameDrafts=recipes.every(r=>isDeepStrictEqual(existingRecipes.docs.find(doc=>doc.id===r.id)?.data(),r));
   if(approvalReference!==undefined){
    const auditRef=db.collection('catalogueRecoveryApprovals').doc(branchId);
    const audit=await tx.get(auditRef);
    const identity={branchId,reviewReference:approvalReference,approvedByUid:actor.uid,productIds:products.map(p=>p.id).sort(),recipeIds:recipes.map(r=>r.id).sort()};
    const sameApproved=recipes.every(r=>isDeepStrictEqual(existingRecipes.docs.find(doc=>doc.id===r.id)?.data(),{...r,approved:true}));
    if(audit.exists){
     const saved=audit.data()!;
     if(!sameProducts||!sameApproved||!Object.entries(identity).every(([k,v])=>isDeepStrictEqual(saved[k],v)))throw new CatalogueRecoveryError(409,'Stored BOM approval conflicts with reviewed batch.');
     return {...result,alreadyImported:true,bomApproved:true,alreadyApproved:true};
    }
    if(!sameProducts||!sameDrafts||existingRecipes.docs.some(d=>recipes.some(r=>d.data().productId===r.productId&&d.id!==r.id)))throw new CatalogueRecoveryError(409,'Exact stored inactive products and draft BOMs required for approval.');
    for(const recipe of recipes)tx.update(db.collection('bomRecipes').doc(recipe.id),{approved:true});
    tx.create(auditRef,{...identity,approvedAt:new Date().toISOString()});
    return {...result,alreadyImported:true,bomApproved:true,alreadyApproved:false};
   }
   if(sameProducts&&sameDrafts){
    return {...result,alreadyImported:true};
   }
   try {
    validateFiveProductRecoveryPreview(products,existingProducts);
   } catch {
    throw new CatalogueRecoveryError(409,'Existing product conflict; no overwrite permitted.');
   }
   if(existingRecipes.docs.some(d=>recipes.some(r=>d.id===r.id||d.data().productId===r.productId)))throw new CatalogueRecoveryError(409,'Existing BOM conflict; no overwrite permitted.');
   if(!options.preview){
    for(const p of products)tx.create(db.collection('products').doc(p.id),p);
    for(const r of recipes)tx.create(db.collection('bomRecipes').doc(r.id),r);
   }
   return {...result,alreadyImported:false};
  });
 }
}

/** Local demo entry point for the same transaction used by the owner import. */
export class PosRecoveryRehearsalRepository {
 constructor(private app:App){}
 async createInactiveBatch(actor:Owner,input:{products:unknown;recipes:unknown}){
  const host=process.env.FIRESTORE_EMULATOR_HOST||'';
  if(process.env.NODE_ENV==='production'||!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(host)||!this.app.options.projectId?.startsWith('demo-'))throw Error('Local demo emulator required.');
  return new PosCatalogueRecoveryRepository(getFirestore(this.app)).createInactiveBatch(actor,input);
 }
}
