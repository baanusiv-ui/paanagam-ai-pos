import type { App, Firestore } from './backendTypes';
const getFirestore = (_app: App, _dbId?: string): Firestore => { throw new Error('Firestore retired (Supabase-only).'); };
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Ingredient,Recipe} from '../types/domain';
import {validateFiveProductRecoveryPreview} from './productCatalogue';
import {CatalogueRecoveryError,validateRecoveryBom} from './posRecoveryRehearsalRepository';
import {convertUnitQty} from '../engines/unitConversionEngine';

const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(v);
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&v>0;
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const only=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).every(k=>keys.includes(k));
const unique=(v:string[])=>new Set(v).size===v.length;
const branchId='branch_valayapatty';
type Owner={uid:string;role:string;branchId:string};

/** First-opening master review: exact nine explicitly reviewed masters and two
 * reviewed direct-input semi-finished BOMs. No inferred stock, tax or cost.
 * Five finished BOMs are validated using the existing catalogue validator. */
export function validateMasterBootstrap(input:unknown){
 if(!obj(input)||!only(input,['ingredients','semiFinishedRecipes','products','recipes','reviewReference'])||
 !Array.isArray(input.ingredients)||input.ingredients.length!==9||
 !Array.isArray(input.semiFinishedRecipes)||input.semiFinishedRecipes.length!==2||
 typeof input.reviewReference!=='string'||! /^[A-Za-z0-9_.\/-]{1,100}$/.test(input.reviewReference))throw Error('Explicit master and source review required.');
 const ingredients=input.ingredients.map(raw=>{
  if(!obj(raw)||!only(raw,['id','name','tamilName','unit','storageUnit','consumptionUnit','purchaseUnit','purchaseToStorageFactor','storageToConsumptionFactor','purchasePricePaise','pricePerStorageUnitPaise','defaultClassification','category','perishable','reorderLevel','safetyStock','active','semiFinishedRecipeId'])||
  !id(raw.id)||typeof raw.name!=='string'||!raw.name.trim()||typeof raw.tamilName!=='string'||typeof raw.category!=='string'||!raw.category.trim()||
  !['g','ml','nos'].includes(String(raw.unit))||raw.storageUnit!==raw.unit||raw.consumptionUnit!==raw.unit||raw.storageToConsumptionFactor!==1||
  typeof raw.perishable!=='boolean'||raw.active!==true||!money(raw.reorderLevel)||!money(raw.safetyStock))throw Error('Explicit valid base-unit master required.');
  if(raw.defaultClassification==='SEMI_FINISHED'){
   if(raw.unit!=='ml'||!id(raw.semiFinishedRecipeId)||raw.purchasePricePaise!==undefined||raw.purchaseUnit!==undefined||raw.purchaseToStorageFactor!==undefined||raw.pricePerStorageUnitPaise!==undefined)throw Error('Semi-finished value must come from production, not assumed purchase costs.');
  }else{
   if(!['RAW_MATERIAL','PACKAGING'].includes(String(raw.defaultClassification))||raw.semiFinishedRecipeId!==undefined||
   !money(raw.purchasePricePaise)||raw.purchasePricePaise===0||!positive(raw.pricePerStorageUnitPaise)||!positive(raw.purchaseToStorageFactor)||
   !['kg','g','l','ml','nos','pkt'].includes(String(raw.purchaseUnit)))throw Error('Explicit positive purchase cost and unit conversion required.');
   const expected=raw.purchaseUnit===raw.unit?1:raw.purchaseUnit==='kg'&&raw.unit==='g'?1000:raw.purchaseUnit==='l'&&raw.unit==='ml'?1000:raw.purchaseUnit==='pkt'&&raw.unit==='nos'&&raw.defaultClassification==='PACKAGING'?raw.purchaseToStorageFactor:0;
   if(expected!==raw.purchaseToStorageFactor||!Number.isSafeInteger(expected)||Math.abs(raw.purchasePricePaise/expected-raw.pricePerStorageUnitPaise)>1e-8||
   (raw.defaultClassification==='PACKAGING')!==(raw.unit==='nos'))throw Error('Purchase and storage unit cost mismatch.');
  }
  return raw as unknown as Ingredient;
 });
 if(!unique(ingredients.map(i=>i.id))||!unique(ingredients.map(i=>i.name.trim().toLowerCase()))||
 ingredients.filter(i=>i.defaultClassification==='RAW_MATERIAL').length!==6||
 ingredients.filter(i=>i.defaultClassification==='PACKAGING').length!==1||
 ingredients.filter(i=>i.defaultClassification==='SEMI_FINISHED').length!==2)throw Error('Exactly six raw materials, one packaging material and two semi-finished masters required.');
 const semi=input.semiFinishedRecipes.map(raw=>{
  if(!obj(raw)||!only(raw,['id','productId','name','targetType','semiFinishedIngredientId','version','yieldPortions','batchSizeQty','batchSizeUnit','expectedYieldQty','actualYieldAvgQty','approved','packagingCostPaise','energyAllocationPaise','ingredients'])||
  !id(raw.id)||!id(raw.semiFinishedIngredientId)||raw.productId!==raw.semiFinishedIngredientId||typeof raw.name!=='string'||!raw.name.trim()||
  raw.targetType!=='SEMI_FINISHED'||raw.version!==1||raw.yieldPortions!==1||raw.batchSizeUnit!=='ml'||!positive(raw.batchSizeQty)||!positive(raw.expectedYieldQty)||raw.actualYieldAvgQty!==raw.expectedYieldQty||
  raw.approved!==true||raw.packagingCostPaise!==0||!money(raw.energyAllocationPaise)||!Array.isArray(raw.ingredients)||raw.ingredients.length<1||raw.ingredients.length>7)throw Error('Complete explicitly reviewed semi-finished BOM required.');
  const output=ingredients.find(i=>i.id===raw.semiFinishedIngredientId&&i.defaultClassification==='SEMI_FINISHED'&&i.semiFinishedRecipeId===raw.id);
  if(!output)throw Error('Semi-finished output mapping mismatch.');
  const ids:string[]=[];
  for(const line of raw.ingredients){
   if(!obj(line)||!only(line,['ingredientId','qtyPerBatch','unit','prepLossPercent','cookLossPercent','wastagePercent','lineType'])||
   !id(line.ingredientId)||!positive(line.qtyPerBatch)||!['g','ml','kg','l'].includes(String(line.unit))||
   line.prepLossPercent!==0||line.cookLossPercent!==0||(line.wastagePercent!==undefined&&line.wastagePercent!==0)||line.lineType!=='INGREDIENT')throw Error('Direct measured raw input required; additional losses not supported in bootstrap.');
   const source=ingredients.find(i=>i.id===line.ingredientId&&i.defaultClassification==='RAW_MATERIAL');
   if(!source||!positive(convertUnitQty({qty:line.qtyPerBatch,fromUnit:line.unit as 'g'|'ml'|'kg'|'l',toUnit:source.storageUnit||source.unit,ingredient:source})))throw Error('Invalid semi-finished raw input conversion.');
   ids.push(line.ingredientId);
  }
  if(!unique(ids))throw Error('Duplicate raw input.');
  return raw as unknown as Recipe;
 });
 if(!unique(semi.map(r=>r.id))||!unique(semi.map(r=>r.semiFinishedIngredientId!)))throw Error('Duplicate semi-finished mapping.');
 const products=validateFiveProductRecoveryPreview(input.products,[]);
 const recipes=validateRecoveryBom(input.recipes,products,ingredients,semi);
 if(!unique([...semi,...recipes].map(r=>r.id)))throw Error('Recipe identity conflict.');
 return {ingredients,semiFinishedRecipes:semi,products,recipes,reviewReference:input.reviewReference};
}

/** Server-owned master transaction. The caller must establish the approved
 * named database, human session and deployment authorization before import.
 * Preview never writes. The live route is disabled by default. */
export class PosMasterBootstrapRepository{
 constructor(private db:Firestore){}
 async initialize(actor:Owner,input:unknown,options:{preview:boolean;releaseReference?:string}){
  if(!id(actor.uid)||actor.role!=='OWNER'||actor.branchId!==branchId)throw new CatalogueRecoveryError(403,'Outlet owner required.');
  if(!options.preview&&(!options.releaseReference||! /^[A-Za-z0-9_.\/-]{1,100}$/.test(options.releaseReference)))throw new CatalogueRecoveryError(422,'Explicit operator release reference required.');
  let plan:ReturnType<typeof validateMasterBootstrap>;
  try{plan=validateMasterBootstrap(input);}catch{throw new CatalogueRecoveryError(422,'Invalid complete master and BOM review.');}
  const db=this.db;
  return db.runTransaction(async tx=>{
   const owner=await tx.get(db.collection('users').doc(actor.uid)),admin=await tx.get(db.collection('admins').doc(actor.uid)),branch=await tx.get(db.collection('branches').doc(branchId));
   const profile=owner.data();
   if(!profile||profile.uid!==actor.uid||profile.active!==true||profile.role!=='OWNER'||profile.branchId!==branchId||!admin.exists||branch.data()?.active!==true)throw new CatalogueRecoveryError(403,'Owner authorization changed.');
   const master=await tx.get(db.collection('ingredients').limit(10)),bom=await tx.get(db.collection('bomRecipes').limit(3)),products=await tx.get(db.collection('products').limit(1));
   const auditRef=db.collection('masterBootstrapRehearsals').doc(branchId),audit=await tx.get(auditRef);
   const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):obj(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
   const reviewDigest=createHash('sha256').update(JSON.stringify(canonical(plan))).digest('hex');
   const identity={actorUid:actor.uid,branchId,reviewReference:plan.reviewReference,reviewDigest};
   const same=(docs:typeof master.docs,rows:{id:string}[])=>docs.length===rows.length&&rows.every(r=>isDeepStrictEqual(docs.find(d=>d.id===r.id)?.data(),r));
   const result={ingredientCount:9,semiFinishedCount:2,stockCreated:false,activationAllowed:false,productionClearance:false,reviewDigest};
   if(audit.exists){
    if(!products.empty||!same(master.docs,plan.ingredients)||!same(bom.docs,plan.semiFinishedRecipes)||!Object.entries(identity).every(([k,v])=>isDeepStrictEqual(audit.data()?.[k],v))||
     (!options.preview&&audit.data()?.releaseReference!==options.releaseReference))throw new CatalogueRecoveryError(409,'Stored bootstrap conflicts with reviewed master batch.');
    return {...result,alreadyInitialized:true};
   }
   if(!master.empty||!bom.empty||!products.empty)throw new CatalogueRecoveryError(409,'Empty catalogue required; no overwrite permitted.');
   if(!options.preview){
    for(const row of plan.ingredients)tx.create(db.collection('ingredients').doc(row.id),row);
    for(const row of plan.semiFinishedRecipes)tx.create(db.collection('bomRecipes').doc(row.id),row);
    tx.create(auditRef,{...identity,releaseReference:options.releaseReference});
   }
   return {...result,alreadyInitialized:false};
  });
 }
}

export class PosMasterBootstrapRehearsal{
 constructor(private app:App){}
 async initialize(actor:Owner,input:unknown){
  if(process.env.NODE_ENV==='production'||!/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(process.env.FIRESTORE_EMULATOR_HOST||'')||!this.app.options.projectId?.startsWith('demo-'))throw Error('Local demo emulator required.');
  return new PosMasterBootstrapRepository(getFirestore(this.app)).initialize(actor,input,{preview:false,releaseReference:'local-demo-rehearsal'});
 }
}
