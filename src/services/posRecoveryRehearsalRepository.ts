import type { Firestore } from 'firebase-admin/firestore';
import type { Ingredient, Product, Recipe } from '../types/domain';
import { validateFiveProductRecoveryPreview, validateProductCatalogue } from './productCatalogue';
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

/** Restricted recovery rehearsal: explicit, unapproved, direct-ingredient BOMs.
 * Never guesses a conversion, cost, recipe approval, or opening balance.
 * Semi-finished production and packaging dependencies require separate review.
 */
export function validateRecoveryBom(input:unknown,products:readonly Product[],ingredients:readonly Ingredient[]):Recipe[]{
 if(!Array.isArray(input)||input.length!==products.length||products.length!==5)throw Error('Exactly five complete BOMs required.');
 const recipes=input.map(raw=>{
  if(!obj(raw)||!only(raw,['id','productId','name','targetType','version','yieldPortions','approved','packagingCostPaise','energyAllocationPaise','ingredients','servingSizeLabel','prepInstructions'])||
   !validId(raw.id)||!validId(raw.productId)||typeof raw.name!=='string'||!raw.name.trim()||
   raw.targetType!=='FINISHED_PRODUCT'||raw.version!==1||raw.approved!==false||
   !positive(raw.yieldPortions)||!Number.isSafeInteger(raw.yieldPortions)||
   !money(raw.packagingCostPaise)||!money(raw.energyAllocationPaise)||
   (raw.servingSizeLabel!==undefined&&typeof raw.servingSizeLabel!=='string')||
   (raw.prepInstructions!==undefined&&typeof raw.prepInstructions!=='string')||
   !Array.isArray(raw.ingredients)||raw.ingredients.length===0||raw.ingredients.length>50)throw Error('Complete inactive version-one BOM required.');
  const product=products.find(p=>p.id===raw.productId&&p.recipeId===raw.id);
  if(!product||product.packagingCostPaise!==raw.packagingCostPaise)throw Error('Product/BOM association or packaging mismatch.');
  const lines=raw.ingredients.map(line=>{
   if(!obj(line)||!only(line,['ingredientId','qtyPerBatch','unit','prepLossPercent','cookLossPercent','wastagePercent'])||
    !validId(line.ingredientId)||!positive(line.qtyPerBatch)||typeof line.unit!=='string'||!parseUnitOfMeasure(line.unit)||
    !loss(line.prepLossPercent)||!loss(line.cookLossPercent)||(line.wastagePercent!==undefined&&!loss(line.wastagePercent)))throw Error('Invalid or unsupported direct BOM line.');
   const ing=ingredients.find(i=>i.id===line.ingredientId&&i.active===true);
   if(!ing||!parseUnitOfMeasure(ing.storageUnit||ing.unit)||ing.semiFinishedRecipeId||
      !['PRIMARY','SECONDARY','RAW_MATERIAL'].includes(String(ing.defaultClassification)))throw Error('Verified active direct ingredient required.');
   const typed=line as unknown as Recipe['ingredients'][number];
   validateStockedRecipeLine(typed,[ing],[]);
   if(!positive(convertUnitQty({qty:typed.qtyPerBatch,fromUnit:typed.unit!,toUnit:ing.storageUnit||ing.unit,ingredient:ing})))throw Error('Invalid ingredient conversion.');
   return typed;
  });
  if(!distinct(lines.map(l=>l.ingredientId)))throw Error('Duplicate BOM ingredient.');
  return {...raw,ingredients:lines} as unknown as Recipe;
 });
 if(!distinct(recipes.map(r=>r.id))||!distinct(recipes.map(r=>r.productId)))throw Error('Duplicate BOM association.');
 return recipes;
}

/** Local emulator only; no production endpoint or automatic activation. */
export class PosRecoveryRehearsalRepository {
 constructor(private db:Firestore){}
 async createInactiveBatch(actor:Owner,input:{products:unknown;recipes:unknown}){
  const host=process.env.FIRESTORE_EMULATOR_HOST||'';
  if(process.env.NODE_ENV==='production'||!/^(127\.0\.0\.1|localhost):[0-9]+$/.test(host)||!this.db.projectId.startsWith('demo-'))throw Error('Local demo emulator required.');
  if(!validId(actor.uid)||actor.role!=='OWNER'||actor.branchId!==branchId)throw Error('Outlet owner required.');
  return this.db.runTransaction(async tx=>{
   const owner=await tx.get(this.db.collection('users').doc(actor.uid));
   const branch=await tx.get(this.db.collection('branches').doc(branchId));
   const admin=await tx.get(this.db.collection('admins').doc(actor.uid));
   const profile=owner.data();
   if(!profile||profile.uid!==actor.uid||profile.role!=='OWNER'||profile.active!==true||profile.branchId!==branchId||branch.data()?.active!==true||!admin.exists)throw Error('Owner authorization changed.');
   const existing=await tx.get(this.db.collection('products').limit(501));
   const existingRecipes=await tx.get(this.db.collection('bomRecipes').limit(501));
   const master=await tx.get(this.db.collection('ingredients').limit(501));
   if(existing.size>500||existingRecipes.size>500||master.size>500)throw Error('Rehearsal capacity exceeded.');
   const products=validateFiveProductRecoveryPreview(input.products,validateProductCatalogue(existing.docs.map(d=>({id:d.id,data:d.data()}))));
   if(!products.every(p=>validId(p.id)&&validId(p.recipeId)))throw Error('Invalid recovery identity.');
   const ingredients=master.docs.map(d=>d.data()).filter(d=>validId(d.id)&&master.docs.some(x=>x.id===d.id&&x.data().id===d.id)) as Ingredient[];
   const recipes=validateRecoveryBom(input.recipes,products,ingredients);
   if(existingRecipes.docs.some(d=>recipes.some(r=>d.id===r.id||d.data().productId===r.productId)))throw Error('Existing BOM conflict.');
   for(const p of products)tx.create(this.db.collection('products').doc(p.id),p);
   for(const r of recipes)tx.create(this.db.collection('bomRecipes').doc(r.id),r);
   return {productCount:products.length,recipeCount:recipes.length,activationAllowed:false,productionClearance:false};
  });
 }
}
