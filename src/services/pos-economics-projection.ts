import type {Sale} from '../types/domain';
import {istDateKey} from '../utils/navigation';
import {grossProductDemand} from './intelligenceExportSnapshot';

const safeId=(v:unknown):v is string=>typeof v==='string'&&v.length>0&&v.length<=200&&!v.includes('/');
const money=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0;
const add=(a:number,b:number)=>{const n=a+b;if(!Number.isSafeInteger(n))throw Error('Unsafe economics aggregate');return n;};
type Row={productId:string;grossUnitsSold:number;postedLineTotalPaise:number;costedUnits:number;recordedFifoCostPaise:number|null};
type RecipeInput={id?:unknown;productId?:unknown;name?:unknown;approved?:unknown;version?:unknown;yieldPortions?:unknown;targetType?:unknown;ingredients?:unknown};
type IngredientInput={id?:unknown;active?:unknown;costStatus?:unknown};
export function projectGrossItemEconomics(sales:Sale[],day:string):Row[]{
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day)throw Error('Invalid business day');
 if(sales.length>1000||new Set(sales.map(s=>s.id)).size!==sales.length)throw Error('Invalid sales identity or capacity');
 // Reuse the existing product demand and sale line reconciliation.
 const expected=grossProductDemand(sales,day);
 const map=new Map<string,Row>();
 for(const sale of sales){
  if(istDateKey(sale.createdAt)!==day)continue;
  for(const line of sale.items){
   const r=map.get(line.productId)??{productId:line.productId,grossUnitsSold:0,postedLineTotalPaise:0,costedUnits:0,recordedFifoCostPaise:0};
   r.grossUnitsSold=add(r.grossUnitsSold,line.qty);r.postedLineTotalPaise=add(r.postedLineTotalPaise,line.lineTotalPaise);
   if(line.costed===true&&money(line.fifoCostPaise)){
    r.costedUnits=add(r.costedUnits,line.qty);
    if(r.recordedFifoCostPaise!==null)r.recordedFifoCostPaise=add(r.recordedFifoCostPaise,line.fifoCostPaise);
   }else r.recordedFifoCostPaise=null;
   map.set(line.productId,r);
  }
 }
 if(map.size!==expected.length||expected.some(r=>map.get(r.productId)?.grossUnitsSold!==r.grossUnitsSold))throw Error('Item demand mismatch');
 return [...map.values()].sort((a,b)=>a.productId.localeCompare(b.productId));
}
// Master readiness only: never derive actual cost from costStatus or a recipe version.
// Do not expose ingredient identities, supplier/lot identifiers, contacts or raw documents.
export function projectBomReadiness(recipes:RecipeInput[],ingredients:IngredientInput[],verified?:Set<string>){
 if(recipes.length>1000||ingredients.length>500)throw Error('BOM readiness capacity exceeded');
 const masters=new Map<string,IngredientInput>();
 for(const ingredient of ingredients){
  if(!safeId(ingredient.id)||masters.has(ingredient.id))throw Error('Invalid ingredient identity');
  masters.set(ingredient.id,ingredient);
 }
 const byProduct=new Map<string,{productId:string;approvedRecipeCount:number;unverifiedIngredientCount:number;recipeYieldPortions:number|null}>();
 const seen=new Set<string>();
 for(const recipe of recipes){
  if(!safeId(recipe.id)||seen.has(recipe.id))throw Error('Invalid recipe identity');
  seen.add(recipe.id);
  if(recipe.approved!==true||recipe.targetType!=='FINISHED_PRODUCT')continue;
  if(!safeId(recipe.productId))throw Error('Invalid recipe product');
  const r=byProduct.get(recipe.productId)??{productId:recipe.productId,approvedRecipeCount:0,unverifiedIngredientCount:0,recipeYieldPortions:null};
  r.approvedRecipeCount++;
  const lines=recipe.ingredients;
  if(!Array.isArray(lines)||lines.length<1||lines.length>500)throw Error('Invalid recipe lines');
  for(const line of lines){
   if(!line||typeof line!=='object')throw Error('Invalid recipe line');
   const i=safeId(line.ingredientId)?masters.get(line.ingredientId):undefined;
   if(!i||i.active!==true||(verified?!verified.has(String(i.id)):i.costStatus!=='VERIFIED_GRN')||(line.lineType!==undefined&&line.lineType!=='INGREDIENT')||line.semiFinishedRecipeId!=null)r.unverifiedIngredientCount++;
  }
  r.recipeYieldPortions=r.approvedRecipeCount===1&&typeof recipe.yieldPortions==='number'&&Number.isSafeInteger(recipe.yieldPortions)&&recipe.yieldPortions>0?recipe.yieldPortions:null;
  byProduct.set(recipe.productId,r);
 }
 return [...byProduct.values()].sort((a,b)=>a.productId.localeCompare(b.productId));
}

export type ApprovedBomCostProjection = {
  productId: string;
  approvedRecipeCount: number;
  yieldPortions: number | null;
  verifiedLineCount: number;
  totalLineCount: number;
  estimatedBatchCostPaise: number | null;
  estimatedCostPerServingPaise: number | null;
  suggestedPricePaise: number | null;
};

/** Privacy-safe read-only BOM estimated cost projection per finished product.
 * Exposes NO supplier IDs, lot IDs, ingredient names, or contact data.
 * Never fabricates missing purchase rates or yields; preserves food-cost x3 rule.
 */
export function projectApprovedBomCostProjection(
  recipes: RecipeInput[],
  ingredients: IngredientInput[],
  verifiedUnitRatePaise: ReadonlyMap<string, number>
): ApprovedBomCostProjection[] {
  const activeIds = new Set<string>();
  for (const ing of ingredients) {
    if (safeId(ing.id) && ing.active === true) activeIds.add(ing.id);
  }
  const byProduct = new Map<string, ApprovedBomCostProjection>();
  for (const recipe of recipes) {
    if (recipe.approved !== true || recipe.targetType !== 'FINISHED_PRODUCT') continue;
    if (!safeId(recipe.productId) || !Array.isArray(recipe.ingredients) || recipe.ingredients.length < 1) continue;
    const prev = byProduct.get(recipe.productId);
    const approvedRecipeCount = (prev?.approvedRecipeCount ?? 0) + 1;
    const totalLineCount = recipe.ingredients.length;
    let verifiedLineCount = 0;
    let batchCost = 0;
    let complete = true;
    for (const line of recipe.ingredients) {
      if (!line || typeof line !== 'object') { complete = false; continue; }
      const l = line as Record<string, unknown>;
      const id = safeId(l.ingredientId) ? l.ingredientId : null;
      const qty = typeof l.qty === 'number' && Number.isFinite(l.qty) && l.qty > 0 ? l.qty : null;
      const rate = id && activeIds.has(id) ? verifiedUnitRatePaise.get(id) ?? null : null;
      if (id && qty !== null && rate !== null && Number.isSafeInteger(rate) && rate >= 0) {
        verifiedLineCount += 1;
        const lineCost = Math.ceil(qty * rate);
        if (!Number.isSafeInteger(batchCost + lineCost)) { complete = false; continue; }
        batchCost += lineCost;
      } else {
        complete = false;
      }
    }
    const yieldPortions =
      approvedRecipeCount === 1 &&
      typeof recipe.yieldPortions === 'number' &&
      Number.isSafeInteger(recipe.yieldPortions) &&
      recipe.yieldPortions > 0
        ? recipe.yieldPortions
        : null;
    const estimatedBatchCostPaise = approvedRecipeCount === 1 && complete ? batchCost : null;
    const estimatedCostPerServingPaise =
      estimatedBatchCostPaise !== null && yieldPortions !== null
        ? Math.ceil(estimatedBatchCostPaise / yieldPortions)
        : null;
    const suggestedPricePaise =
      estimatedCostPerServingPaise !== null && estimatedCostPerServingPaise > 0
        ? estimatedCostPerServingPaise * 3
        : null;
    byProduct.set(recipe.productId, {
      productId: recipe.productId,
      approvedRecipeCount,
      yieldPortions,
      verifiedLineCount: approvedRecipeCount === 1 ? verifiedLineCount : 0,
      totalLineCount: approvedRecipeCount === 1 ? totalLineCount : 0,
      estimatedBatchCostPaise,
      estimatedCostPerServingPaise,
      suggestedPricePaise,
    });
  }
  return [...byProduct.values()].sort((a, b) => a.productId.localeCompare(b.productId));
}
