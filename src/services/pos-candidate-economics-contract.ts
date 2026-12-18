// Strict optional candidate economics payload; gross posted sales, not net contribution.
export type ItemEconomics={productId:string;grossUnitsSold:number;postedLineTotalPaise:number;costedUnits:number;recordedFifoCostPaise:number|null};
export type BomReadiness={productId:string;approvedRecipeCount:number;unverifiedIngredientCount:number;recipeYieldPortions:number|null};
export type CandidateEconomics={items:ItemEconomics[];bomReadiness:BomReadiness[]};
const integer=(v:unknown,min=0,max=Number.MAX_SAFE_INTEGER):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<=max;
const id=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(v);
function row(v:unknown,keys:string[]):Record<string,unknown>{
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw Error('Unexpected economics fields');
 return v as Record<string,unknown>;
}
export function validateCandidateEconomics(value:unknown,demand:readonly {productId:string;grossUnitsSold:number}[],gross:unknown):CandidateEconomics|null{
 if(value==null)return null;
 if(!integer(gross))throw Error('Invalid gross collected amount');
 const e=row(value,['items','bomReadiness']);
 if(!Array.isArray(e.items)||!Array.isArray(e.bomReadiness)||e.items.length>10000||e.items.length!==demand.length||e.bomReadiness.length>1000)throw Error('Invalid economics coverage');
 const expected=new Map(demand.map(d=>[d.productId,d.grossUnitsSold]));
 const seen=new Set<string>();let total=0;
 const items=e.items.map(v=>{
  const r=row(v,['productId','grossUnitsSold','postedLineTotalPaise','costedUnits','recordedFifoCostPaise']);
  const {productId,grossUnitsSold,postedLineTotalPaise,costedUnits,recordedFifoCostPaise}=r;
  if(!id(productId)||seen.has(productId)||!integer(grossUnitsSold,1)||expected.get(productId)!==grossUnitsSold||!integer(postedLineTotalPaise)||!integer(costedUnits,0,grossUnitsSold)||!(recordedFifoCostPaise===null||integer(recordedFifoCostPaise))||((costedUnits===grossUnitsSold)!==(recordedFifoCostPaise!==null)))throw Error('Unreconciled item economics');
  seen.add(productId);total+=postedLineTotalPaise;
  if(!integer(total))throw Error('Unsafe item aggregate');
  return {productId,grossUnitsSold,postedLineTotalPaise,costedUnits,recordedFifoCostPaise};
 });
 if(total!==gross)throw Error('Gross line totals do not reconcile');
 seen.clear();
 const bomReadiness=e.bomReadiness.map(v=>{
  const r=row(v,['productId','approvedRecipeCount','unverifiedIngredientCount','recipeYieldPortions']);
  const {productId,approvedRecipeCount,unverifiedIngredientCount,recipeYieldPortions}=r;
  if(!id(productId)||seen.has(productId)||!integer(approvedRecipeCount,1,1000)||!integer(unverifiedIngredientCount,0,500*approvedRecipeCount)||!(recipeYieldPortions===null||(approvedRecipeCount===1&&integer(recipeYieldPortions,1))))throw Error('Invalid BOM readiness');
  seen.add(productId);return {productId,approvedRecipeCount,unverifiedIngredientCount,recipeYieldPortions};
 });
 return {items,bomReadiness};
}
