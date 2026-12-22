import {expect,it} from 'vitest';
import {reviewMasters} from '../services/masterReview';
import {eligibleBom,type Book} from '../services/openingBook';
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
