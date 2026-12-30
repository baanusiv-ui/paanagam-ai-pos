import type {PurchaseBatch,ProductionBatch} from '../types/domain';
export type PreparedCoffeeProduction=ProductionBatch & {pendingPreparedCoffeeCups?:number;measuredBulkMl?:number};
export function pendingPreparedCoffeeCups(lots:PurchaseBatch[],production:ProductionBatch[],branchId:string):number{
 const records=(production as PreparedCoffeeProduction[]).filter(p=>p.pendingPreparedCoffeeCups!==undefined&&p.branchId===branchId);
 if(records.length>1)throw Error('More than one initial prepared coffee order requires reconciliation.');
 for(const p of records){
  const count=p.pendingPreparedCoffeeCups!,bulk=p.measuredBulkMl,l=lots.find(x=>x.productionBatchId===p.id);
  if(!Number.isSafeInteger(count)||count<1||count>50||typeof bulk!=='number'||!Number.isFinite(bulk)||bulk<0||
   !l||l.ingredientId!=='ing_coffee_decoction'||l.branchId!==branchId||l.sourceType!=='PRODUCTION'||
   p.semiFinishedRecipeId!=='rec_sf_coffee_decoction_v1'||p.semiFinishedIngredientId!=='ing_coffee_decoction'||
   l.initialQty!==Number((bulk+count*20).toFixed(6)))throw Error('Prepared coffee order source is not reconciled.');
  if(l.status==='EXPIRED'||l.remainingQty<=bulk)return 0;
  if(l.remainingQty!==l.initialQty)throw Error('Partially reconciled prepared coffee order; owner review required.');
  return count;
 }
 return 0;
}
