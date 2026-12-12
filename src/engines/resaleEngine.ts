import { Ingredient, Product, PurchaseBatch, Supplier } from '../types/domain';
import { consumeIngredientFIFO,isBatchEligibleForConsumption } from './fifoEngine';
import { normalizeUnit } from './unitConversionEngine';
export interface ResaleInput {name:string;tamilName:string;sku:string;barcode:string;category:string;ingredientId:string;supplierId:string;storageQtyPerSale:number;pricePaise:number;taxRatePercent:number;taxInclusive:boolean;isVeg:boolean;}
export interface ResaleDraft {product:Product;branchId:string;}
export function createResaleDraft(input:ResaleInput, products:Product[], ingredients:Ingredient[],suppliers:Supplier[],id:string,branchId:string):ResaleDraft {
 const name=input.name.trim(),sku=input.sku.trim().toUpperCase(),barcode=input.barcode.trim();
 if(!id||!branchId||branchId==='ALL'||!name||!sku||!input.category.trim()) throw Error('Branch, name, category and SKU are required.');
 if(products.some(p=>p.sku.trim().toUpperCase()===sku||(barcode&&p.barcode===barcode))) throw Error('SKU or barcode already exists.');
 const ing=ingredients.find(i=>i.id===input.ingredientId&&i.active!==false&&i.defaultClassification==='PURCHASED_FINISHED');
 if(!ing) throw Error('Link an active purchased-finished ingredient from the ingredient master.');
 if(!suppliers.some(s=>s.id===input.supplierId&&s.active!==false)||ing.supplierId!==input.supplierId) throw Error('Link the active supplier assigned to this ingredient.');
 if(!Number.isFinite(input.storageQtyPerSale)||input.storageQtyPerSale<=0||Number(input.storageQtyPerSale.toFixed(6))!==input.storageQtyPerSale) throw Error('Enter positive storage quantity per sale (up to six decimals).');
 if(!Number.isSafeInteger(input.pricePaise)||input.pricePaise<=0||!Number.isFinite(input.taxRatePercent)||input.taxRatePercent<0||input.taxRatePercent>100) throw Error('Enter valid selling price and explicit tax rate.');
 return {branchId,product:{id,sku,barcode,name,tamilName:input.tamilName.trim(),category:input.category.trim(),productType:'RESALE',resaleIngredientId:ing.id,resaleSupplierId:input.supplierId,resaleStorageQtyPerSale:input.storageQtyPerSale,pricePaise:input.pricePaise,taxRatePercent:input.taxRatePercent,taxInclusive:input.taxInclusive,packagingCostPaise:0,description:'',allergens:[],isVeg:input.isVeg,available:false,department:'BAKERY',modifiers:[]}};
}
export function previewResale(draft:ResaleDraft,batches:PurchaseBatch[],ingredients:Ingredient[],quantity:number,day:string) {
 const p=draft.product,ing=ingredients.find(i=>i.id===p.resaleIngredientId&&i.active!==false&&i.defaultClassification==='PURCHASED_FINISHED');
 if(p.productType!=='RESALE'||!ing||!p.resaleSupplierId||!p.resaleStorageQtyPerSale||!Number.isInteger(quantity)||quantity<=0) throw Error('Invalid resale quantity or configuration.');
 const eligible=batches.filter(b=>b.ingredientId===ing.id&&b.supplierId===p.resaleSupplierId&&isBatchEligibleForConsumption(b,draft.branchId,day));
 const stock=eligible.reduce((s,b)=>s+b.remainingQty,0);
 const availableUnits=Math.floor((stock+1e-9)/p.resaleStorageQtyPerSale);
 const need=Number((quantity*p.resaleStorageQtyPerSale).toFixed(6));
 // Preview is non-posting: invalid or uncosted stock must remain visible as
 // unverified, not be silently skipped in favour of a later costed batch.
 let allocation:ReturnType<typeof consumeIngredientFIFO>|null=null;
 try { allocation=consumeIngredientFIFO(eligible,draft.branchId,ing.id,need,'preview',true,day); } catch { /* no verified cost */ }
 const verified=allocation!==null&&allocation.shortfallQty===0&&allocation.allocations.length>0&&allocation.allocations.every(a=>Number.isFinite(a.unitCostPaise)&&a.unitCostPaise>0);
 const netUnitPaise=p.taxInclusive?Math.round(p.pricePaise*100/(100+p.taxRatePercent)):p.pricePaise;
 const verifiedAllocation=verified?allocation:null;
 const costPaise=verifiedAllocation?.totalCostPaise??null;
 const netRevenuePaise=netUnitPaise*quantity;
 return {storageUnit:normalizeUnit(ing.storageUnit||ing.unit),availableUnits,quantity,stock,verified:verifiedAllocation!==null,costPaise,netRevenuePaise,marginBeforeOtherCostsPaise:costPaise===null?null:netRevenuePaise-costPaise,allocations:verifiedAllocation?.allocations??[]};
}
