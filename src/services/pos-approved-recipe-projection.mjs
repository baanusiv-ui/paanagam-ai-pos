// Candidate contract for private PBOS review, NOT a publisher or public menu.
// Call only with the scoped POS master snapshot. Do not compute FIFO or convert
// units here; reuse existing POS engines in the eventual consumer integration.
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,200}$/.test(x);
const positive=x=>typeof x==='number'&&Number.isFinite(x)&&x>0&&x<=1e12;
const rate=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<=1e12;
const units=new Set(['kg','g','l','ml','nos','pkt','box','tray','portion','pcs','piece']);
const losses=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0&&x<100;
function unique(rows,max){
 if(!Array.isArray(rows)||rows.length>max)throw Error('Projection capacity exceeded');
 const seen=new Set();for(const r of rows){if(!r||!id(r.id)||seen.has(r.id))throw Error('Ambiguous master identity');seen.add(r.id);}
}
export function projectApprovedRecipeCosting(recipes,ingredients){
 unique(recipes,1000);unique(ingredients,500);
 const masters=new Map(ingredients.map(i=>[i.id,i]));
 const grouped=new Map();
 for(const r of recipes){
  if(r.approved!==true||r.targetType!=='FINISHED_PRODUCT')continue;
  if(!id(r.productId))throw Error('Invalid recipe product');
  const group=grouped.get(r.productId)??[];group.push(r);grouped.set(r.productId,group);
 }
 return [...grouped.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([productId,group])=>{
  // Never silently pick one of multiple approved versions.
  if(group.length!==1)return {productId,state:'ambiguous_recipe',recipe:null};
  const r=group[0];
  if(!Number.isSafeInteger(r.version)||r.version<1||!Number.isSafeInteger(r.yieldPortions)||r.yieldPortions<1||!Array.isArray(r.ingredients)||!r.ingredients.length||r.ingredients.length>500)return {productId,state:'invalid_recipe',recipe:null};
  const lines=r.ingredients.map(line=>{
   const i=masters.get(line?.ingredientId);
   const storageUnit=i?.storageUnit??i?.unit;
   const simple=line&&(line.lineType===undefined||line.lineType==='INGREDIENT')&&!line.semiFinishedRecipeId&&!line.isOptional&&!line.sizeVariant&&!line.orderTypes?.length&&!line.substitutes?.length;
   const unit=line?.unit??i?.consumptionUnit??storageUnit;
   if(!simple||!i||i.active!==true||!units.has(unit)||!units.has(storageUnit)||!positive(line.qtyPerBatch)||!losses(line.prepLossPercent)||!losses(line.cookLossPercent)||(line.wastagePercent!==undefined&&!losses(line.wastagePercent)))return {state:'unresolved_line',ingredientId:id(line?.ingredientId)?line.ingredientId:null};
   const verified=i.costStatus==='VERIFIED_GRN'&&rate(i.pricePerStorageUnitPaise);
   return {state:verified?'verified_master_rate':'unverified_rate',ingredientId:i.id,quantityPerBatch:line.qtyPerBatch,unit,storageUnit,prepLossPercent:line.prepLossPercent,cookLossPercent:line.cookLossPercent,wastagePercent:line.wastagePercent??null,ratePaisePerStorageUnit:verified?i.pricePerStorageUnitPaise:null};
  });
  // Order-dependent packaging, nested recipes and size variants need existing engine evaluation.
  const conditional=!!Object.keys(r.orderTypePackaging??{}).length||!!Object.keys(r.sizeVariantMultipliers??{}).length;
  return {productId,state:conditional||lines.some(l=>l.state!=='verified_master_rate')?'incomplete':'master_rates_available',recipe:{recipeId:r.id,version:r.version,yieldPortions:r.yieldPortions,lines,conditionalCosting:conditional,costBasis:'current_pos_master_not_historical_fifo'}};
 });
}
