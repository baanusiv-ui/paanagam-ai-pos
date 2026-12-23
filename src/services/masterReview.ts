import {ingredientKey as key} from '../engines/ownerIngredients';
import type {Ingredient, Recipe, PurchaseBatch} from '../types/domain';
import {convertUnitQty, validateIngredientUnitConfig} from '../engines/unitConversionEngine';
import {projectApprovedRecipeCosting} from './pos-approved-recipe-projection.mjs';
import {eligibleBom,outletPrices, type Book} from './openingBook';

type ReceiptStamp={branchId:string;receivedAt:string;batches:PurchaseBatch[]};

// Direct-entry lots store invoice midnight. Use the posting timestamp without
// changing the stored lot or the FIFO order used at checkout.
export function purchaseTimeline(branch:string,lots:PurchaseBatch[],receipts:ReceiptStamp[]){
  const stamps=new Map<string,string>();
  const identity=(b:PurchaseBatch)=>JSON.stringify([b.id,b.ingredientId,b.supplierId,b.initialQty,b.unitCostPaise,b.originalInvoiceTotalPaise]);
  for(const receipt of receipts){
    if(receipt.branchId!==branch||!Array.isArray(receipt.batches))continue;
    for(const batch of receipt.batches){
      if(batch.branchId!==branch||batch.sourceType!=='PURCHASE')continue;
      const key=identity(batch);
      stamps.set(key,stamps.has(key)?'':receipt.receivedAt);
    }
  }
  return lots.map(lot=>{
    if(lot.branchId!==branch||lot.sourceType!=='PURCHASE')return lot;
    const stamp=stamps.get(identity(lot));
    return {...lot,receivedAt:stamp??''};
  });
}

// A posted purchase already carries the capitalized cost per storage unit.
// A depleted lot still records a purchase. Never infer a price from stock value.
function latestPurchase(history:PurchaseBatch[]){
  const latest=history[0];
  if(!latest||history.some(l=>!Number.isFinite(Date.parse(l.receivedAt))))return null;
  const sameTime=history.filter(l=>Date.parse(l.receivedAt)===Date.parse(latest.receivedAt));
  if(sameTime.some(l=>l.status!=='ACTIVE'||l.unitCostPaise!==latest.unitCostPaise||
    !Number.isFinite(l.unitCostPaise)||l.unitCostPaise<=0||!Number.isFinite(l.initialQty)||l.initialQty<=0||
    !Number.isSafeInteger(l.originalInvoiceTotalPaise)||l.originalInvoiceTotalPaise!<=0||
    Math.round(l.initialQty*l.unitCostPaise)!==l.originalInvoiceTotalPaise))return null;
  return {rate:latest.unitCostPaise,date:latest.receivedAt};
}

export function verifiedPurchaseIds(branch:string,lots:PurchaseBatch[],receipts:ReceiptStamp[]){
  const timeline=purchaseTimeline(branch,lots,receipts).filter(l=>l.branchId===branch&&l.sourceType==='PURCHASE')
    .sort((a,b)=>Date.parse(b.receivedAt)-Date.parse(a.receivedAt));
  return new Set([...new Set(timeline.map(l=>l.ingredientId))].filter(id=>
    latestPurchase(timeline.filter(l=>l.ingredientId===id))));
}

// Private owner review only. No publisher or historical stock valuation.
export function reviewMasters(scope:{organizationId:string;outletId:string}, book:Book,
  recipes:Recipe[], ingredients:Ingredient[], lots:PurchaseBatch[]) {
  if(scope.organizationId!=='paanagam'||scope.outletId!=='branch_valayapatty'||
    scope.organizationId!==book.organization||scope.outletId!==book.outlet||
    !Number.isSafeInteger(book.version)||book.version<1) throw Error('Invalid catalogue scope or revision');
  const rows=projectApprovedRecipeCosting(recipes,ingredients);
  const names=new Map<string,number>();
  for(const i of ingredients) names.set(key(i.name),(names.get(key(i.name))??0)+1);
  const masters=ingredients.map(i=>{
    const issues=validateIngredientUnitConfig(i).errors;
    if(!i.purchaseUnit) issues.push('Purchase unit missing');
    if(!i.supplierId) issues.push('Supplier missing');
    if(!i.active) issues.push('Inactive');
    if((names.get(key(i.name))??0)>1) issues.push('Possible duplicate');
    const rate=i.costStatus==='VERIFIED_GRN'&&Number.isFinite(i.pricePerStorageUnitPaise)&&i.pricePerStorageUnitPaise!>=0
      ? i.pricePerStorageUnitPaise : null;
    if(rate===null) issues.push('Master rate pending');
    const purchases=lots.filter(l=>l.branchId===scope.outletId&&l.ingredientId===i.id&&l.sourceType==='PURCHASE'&&l.status!=='REJECTED')
      .sort((a,b)=>Date.parse(b.receivedAt)-Date.parse(a.receivedAt));
    const purchase=latestPurchase(purchases);
    const history=purchases.slice(0,5)
      .map(l=>({date:l.receivedAt,rate:Number.isFinite(l.unitCostPaise)&&l.unitCostPaise>0?l.unitCostPaise:null}));
    return {id:i.id,name:i.name,unit:i.storageUnit||i.unit,issues,rate,history,purchase};
  });
  const products=outletPrices(book)!.recipes.map(p=>{
    const bom=eligibleBom(p,recipes);
    const linked=bom&&bom.id===p.bom?.id&&bom.version===p.bom.version&&bom.hash===p.bom.hash;
    const row=rows.find(r=>r.productId===p.id);
    const source=recipes.find(r=>r.id===bom?.id);
    const inputs=linked&&source&&Array.isArray(source.ingredients)?source.ingredients.map(l=>({
      id:l.ingredientId,qty:l.qtyPerBatch,unit:l.unit,prep:l.prepLossPercent,cook:l.cookLossPercent,waste:l.wastagePercent
    })):[];
    const missingPurchases=[...new Set(inputs.flatMap(line=>{
      const ingredient=masters.find(m=>m.id===line.id);
      return ingredient?.purchase?[]:[ingredient?.name??line.id];
    }))];
    const result={id:p.id,inputs,missingPurchases,ingredientPurchasePaise:null as number|null,suggestedPricePaise:null as number|null,purchaseCost:null as number|null,purchaseMargin:null as number|null,cost:null as number|null,margin:null as number|null,
      status:p.tracking==='BILLING_ONLY'?'Billing only':row?.state==='ambiguous_recipe'?'Conflict':!linked?'Pending BOM':'Approved · incomplete'};
    if(!linked||!source||!Array.isArray(source.ingredients)||source.servingSizeLabel!=='Regular 90 ml'||source.expectedYieldQty!==90*source.yieldPortions||
      !row?.recipe||row.recipe.version!==bom.version||row.recipe.conditionalCosting||
      row.recipe.lines.some((l:{state:string})=>l.state==='unresolved_line'))return result;
    let sum=0;
    let purchaseSum:number|null=0;
    for(const line of source.ingredients){
      const i=ingredients.find(i=>i.id===line.ingredientId);
      if([line.prepLossPercent,line.cookLossPercent,line.wastagePercent??0].some(x=>x>90))return result;
      if(!i||!validateIngredientUnitConfig(i).valid||i.semiFinishedRecipeId||line.roleInRecipe==='SEMI_FINISHED')return result;
      try{
        const qty=convertUnitQty({qty:line.qtyPerBatch,fromUnit:line.unit||i.consumptionUnit||i.unit,toUnit:i.storageUnit||i.unit,ingredient:i});
        const retained=[line.prepLossPercent,line.cookLossPercent,line.wastagePercent??0].reduce((v,x)=>v*(1-x/100),1);
        if(row.state==='master_rates_available')sum+=qty*i.pricePerStorageUnitPaise!/retained;
        const purchase=masters.find(m=>m.id===i.id)?.purchase;
        if(!purchase)purchaseSum=null;
        else if(purchaseSum!==null)purchaseSum+=qty*purchase.rate/retained;
      }catch{return result;}
    }
    if(purchaseSum!==null&&source.yieldPortions>0){
      const perServing=Math.round(purchaseSum/source.yieldPortions);
      if(perServing>0&&Number.isSafeInteger(perServing*3)){
        result.ingredientPurchasePaise=perServing;
        result.suggestedPricePaise=perServing*3;
      }
    }
    if(purchaseSum!==null&&Number.isSafeInteger(source.energyAllocationPaise)&&source.energyAllocationPaise>=0){
      const serving=Math.round(purchaseSum/source.yieldPortions+source.energyAllocationPaise);
      if(Number.isSafeInteger(serving)&&serving>0){
        result.purchaseCost=serving;
        result.purchaseMargin=p.pricePaise&&p.pricePaise>0?Number(((p.pricePaise-serving)*100/p.pricePaise).toFixed(1)):null;
        result.status='Approved · purchase cost available';
      }
    }
    const cost=Math.round(sum/source.yieldPortions);
    if(!Number.isSafeInteger(cost)||cost<=0)return result;
    return {...result,status:'Approved · ingredients costed',cost,
      margin:p.pricePaise&&p.pricePaise>0?Number(((p.pricePaise-cost)*100/p.pricePaise).toFixed(1)):null};
  });
  // Only expose reverse links from the versioned catalogue projection.
  const linkedMasters=masters.map(m=>({...m,boms:products.flatMap((p,index)=>
    p.status==='Conflict'||book.recipes[index].tracking!=='FIFO'||!p.inputs.some(l=>l.id===m.id)
      ? [] : [{id:p.id,name:book.recipes[index].name}])}));
  return {products,masters:linkedMasters};
}
