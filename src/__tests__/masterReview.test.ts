import {planImport} from '../services/inventoryImport';
import {expect,it} from 'vitest';
import {purchaseTimeline,reviewMasters} from '../services/masterReview';
import {eligibleBom,outletPrices,recoveredDigest,type Book} from '../services/openingBook';
import {getIngredientUnitCostInfoFIFO} from '../engines/fifoEngine';
import {validateIngredientUnitConfig} from '../engines/unitConversionEngine';
import {exportRecipeWorksheet,importRecipeWorksheet} from '../engines/recipePlanningEngine';
import type {Recipe,Ingredient,PurchaseBatch} from '../types/domain';

const scope={organizationId:'paanagam',outletId:'branch_valayapatty'};
const milk={id:'milk',active:true,name:'Milk',unit:'ml',costStatus:'VERIFIED_GRN',pricePerStorageUnitPaise:5} as Ingredient;
const tea={id:'r',productId:'tea',approved:true,targetType:'FINISHED_PRODUCT',version:1,
  servingSizeLabel:'Regular 90 ml',yieldPortions:2,expectedYieldQty:180,
  ingredients:[{ingredientId:'milk',qtyPerBatch:0.1,unit:'l',prepLossPercent:20,cookLossPercent:0}]} as Recipe;
const product={id:'tea',name:'Tea',category:'Hot',tracking:'FIFO' as const,pricePaise:1250,lines:[]};
const book:Book={sugarNote:'',digest:'fixture',updatedBy:'test',updatedAt:'',gst:'UNREGISTERED',
  openingInventoryPaise:0,openingBalancePaise:0,version:2,organization:scope.organizationId,outlet:scope.outletId,
  recipes:[{...product,bom:eligibleBom(product,[tea])}]};
const lot={id:'lot',ingredientId:'milk',sourceType:'PURCHASE',branchId:'other',unitCostPaise:7,remainingQty:0,receivedAt:'2026-12-01'} as PurchaseBatch;
it('converts litres, applies loss once, divides by yield and rounds ingredient margin',()=>{
  expect(reviewMasters(scope,book,[tea],[milk],[]).products[0]).toMatchObject({cost:313,margin:75});
});
it('withholds missing rates, stale links and conflicting approvals',()=>{
  expect(reviewMasters(scope,book,[tea],[{...milk,costStatus:'UNCOSTED'}],[]).products[0].cost).toBeNull();
  for(const recipes of [[{...tea,version:2}],[tea,{...tea,id:'r2'}],[{...tea,approved:false}]])
    expect(reviewMasters(scope,book,recipes,[milk],[]).products[0].margin).toBeNull();
});
it('keeps tenant, outlet, purchase history and master rates separate',()=>{
  for(const patch of [{organizationId:'other'},{outletId:'ALL'}])
    expect(()=>reviewMasters({...scope,...patch},book,[tea],[milk],[])).toThrow();
  expect(getIngredientUnitCostInfoFIFO([lot],scope.outletId,'milk','2026-12-02').costed).toBe(false);
  const result=reviewMasters(scope,book,[tea],[milk],[lot,{...lot,branchId:scope.outletId}]);
  expect(result.masters[0].history).toHaveLength(1);
  expect(result.masters[0].rate).toBe(5);
});
it('flags normalized duplicates and inconsistent or nonfinite conversion factors',()=>{
  const review=reviewMasters(scope,book,[tea],[milk,{...milk,id:'other',name:' MILK '}],[]);
  expect(review.masters.every(i=>i.issues.includes('Possible duplicate'))).toBe(true);
  for(const factor of [NaN,Infinity,1])expect(validateIngredientUnitConfig({...milk,purchaseUnit:'l',purchaseToStorageFactor:factor}).valid).toBe(false);
});
it('rejects ambiguous worksheet identity before applying planning inputs',()=>{
  const row=exportRecipeWorksheet({recipeId:'r',version:1,servings:1,sizeVariant:'REGULAR',orderType:'DINE_IN',includeOptional:false});
  expect(()=>importRecipeWorksheet(row,[tea,tea])).toThrow(/Ambiguous/);
});
it('uses posted outlet purchases only and leaves master rates and FIFO untouched',()=>{
  const recipe={...tea,energyAllocationPaise:50};
  const catalogue={...book,recipes:[{...product,bom:eligibleBom(product,[recipe])}]};
  const batch:PurchaseBatch={...lot,branchId:scope.outletId,initialQty:100,status:'ACTIVE',originalInvoiceTotalPaise:700};
  const preview=(lots:PurchaseBatch[])=>reviewMasters(scope,catalogue,[recipe],[milk],lots).products[0];
  expect(preview([])).toMatchObject({cost:313,purchaseCost:null,purchaseMargin:null,suggestedPricePaise:null});
  const newer={...batch,id:'new',receivedAt:'2026-12-02',unitCostPaise:8,originalInvoiceTotalPaise:800};
  expect(preview([newer,batch])).toMatchObject({cost:313,purchaseCost:550,purchaseMargin:56,ingredientPurchasePaise:500,suggestedPricePaise:1500});
  expect(preview([{...newer,receivedAt:batch.receivedAt},batch]).purchaseCost).toBeNull();
  for(const patch of [{branchId:'other'},{sourceType:'OPENING' as const},{status:'REJECTED' as const},
    {status:'QUARANTINED' as const},{originalInvoiceTotalPaise:1},{unitCostPaise:0}])
    expect(preview([{...batch,...patch}]).purchaseCost).toBeNull();
  const unpriced={...milk,costStatus:'UNCOSTED' as const,pricePerStorageUnitPaise:undefined};
  expect(reviewMasters(scope,catalogue,[recipe],[unpriced],[newer]).products[0]).toMatchObject({cost:null,purchaseCost:550});
});
it('updates from same-day receipt posting time, asks for missing purchases and blocks price conflicts',()=>{
  const recipe={...tea,energyAllocationPaise:50};
  const catalogue={...book,recipes:[{...product,bom:eligibleBom(product,[recipe])}]};
  const branchId=scope.outletId;
  const first:PurchaseBatch={...lot,branchId,initialQty:100,status:'ACTIVE',originalInvoiceTotalPaise:700};
  const second={...first,id:'second',unitCostPaise:8,originalInvoiceTotalPaise:800};
  const early={branchId,receivedAt:'2026-12-01T08:00:00Z',batches:[first]};
  const late={branchId,receivedAt:'2026-12-01T09:00:00Z',batches:[second]};
  const preview=(lots:PurchaseBatch[],receipts:typeof early[])=>reviewMasters(scope,catalogue,[recipe],[milk],
    purchaseTimeline(branchId,lots,receipts)).products[0];
  expect(preview([],[])).toMatchObject({missingPurchases:['Milk'],purchaseCost:null,purchaseMargin:null});
  expect(preview([first],[early]).purchaseCost).toBe(488);
  expect(preview([second,first],[late,early])).toMatchObject({missingPurchases:[],purchaseCost:550,purchaseMargin:56});
  expect(preview([second,first],[{...late,receivedAt:early.receivedAt},early]).purchaseCost).toBeNull();
  expect(preview([first],[{...early,branchId:'other'}]).purchaseCost).toBeNull();
  expect(first.receivedAt).toBe('2026-12-01');
});

it('links a spelling variant to the existing BOM ID and costs only a verified posted purchase',()=>{
  const ing:Ingredient={...milk,name:'Coriander',id:'existing',unit:'g',storageUnit:'g',costStatus:'UNCOSTED' as const};
  const recipe:Recipe={...tea,yieldPortions:1,expectedYieldQty:90,energyAllocationPaise:0,
    ingredients:[{...tea.ingredients[0],ingredientId:ing.id,qtyPerBatch:5,unit:'g',prepLossPercent:0}]};
  const catalogue={...book,recipes:[{...product,bom:eligibleBom(product,[recipe])}]};
  const [receipt]=planImport({ingredients:[],purchases:[['TEST','2026-12-17','Fixture','','','CORRIANDER',
    '1','kg','100','100','CASH','']]},[ing],[],[],scope.outletId,'fixture','2026-12-17T10:00:00Z').receipts;
  expect(receipt.batches[0]).toMatchObject({ingredientId:'existing',initialQty:1000,unitCostPaise:10});
  const lots=purchaseTimeline(scope.outletId,receipt.batches,[receipt]);
  const result=reviewMasters(scope,catalogue,[recipe],[ing],lots);
  expect(result.masters[0].boms).toEqual([{id:'tea',name:'Tea'}]);
  expect(result.products[0]).toMatchObject({purchaseCost:50,cost:null});
  expect(reviewMasters(scope,catalogue,[recipe],[ing],[]).products[0].purchaseCost).toBeNull();
  expect(reviewMasters(scope,catalogue,[{...recipe,approved:false}],[ing],lots).masters[0].boms).toEqual([]);
});

it('applies the approved Ginger Tea price only to the existing outlet item until an owner changes it',()=>{
 const row={...product,id:'hot_ginger',name:'Ginger Tea',pricePaise:2000};
 const original={...book,digest:recoveredDigest,version:21,recipes:[row]};
 expect(outletPrices(original)?.recipes[0].pricePaise).toBe(1700);
 expect(row.pricePaise).toBe(2000);
 expect(outletPrices({...original,outlet:'other'})).toMatchObject({recipes:[row]});
 const revised={...original,version:22,ownerChangeHistory:[{product:'hot_ginger',action:'price'}]};
 expect(outletPrices(revised)?.recipes[0].pricePaise).toBe(2000);
});
