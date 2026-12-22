import {describe,it,expect} from 'vitest';
import {Ingredient,Recipe,PurchaseBatch} from '../types/domain';
import {calculateRecipePlan,exportRecipeWorksheet,importRecipeWorksheet,safeCsvCell} from '../engines/recipePlanningEngine';
const ing:Ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:true,reorderLevel:1,safetyStock:1};
const recipe:Recipe={id:'r',productId:'p',version:1,yieldPortions:4,packagingCostPaise:0,energyAllocationPaise:0,labourAllocationPaise:0,electricityFuelAllocationPaise:0,approved:true,ingredients:[{ingredientId:'i',qtyPerBatch:400,unit:'ml',prepLossPercent:20,cookLossPercent:0}]};
const lot:PurchaseBatch={id:'b',branchId:'b1',ingredientId:'i',supplierId:'s',batchCode:'L1',initialQty:1000,remainingQty:1000,unitCostPaise:5,receivedAt:'2026-12-09'};
const params={recipe,recipes:[recipe],ingredients:[ing],batches:[lot,{...lot,id:'expired',expiryDate:'2026-12-09'},{...lot,id:'other',branchId:'b2'}],branchId:'b1',servings:8,orderType:'DINE_IN' as const,sizeVariant:'REGULAR' as const,includeOptional:false,netSellingPricePaise:2000,day:'2026-12-10'};
describe('Recipe planning worksheet',()=>{
 it('scales net and gross loss-adjusted quantities and filters stock by expiry and branch',()=>{
  const p=calculateRecipePlan(params);expect(p.factor).toBe(2);expect(p.rows[0].netQty).toBe(800);expect(p.rows[0].grossQty).toBe(1000);expect(p.rows[0].stock).toBe(1000);expect(p.rows[0].shortage).toBe(0);expect(lot.remainingQty).toBe(1000);
  expect(()=>calculateRecipePlan({...params,servings:0})).toThrow();
  expect(()=>calculateRecipePlan({...params,branchId:'ALL'})).toThrow();
 });
 it('rejects invalid dates, duplicated stock and unsafe scaled revenue',()=>{
  for(const day of ['2026-02-30','not-a-date']) expect(()=>calculateRecipePlan({...params,day})).toThrow(/planning date/);
  expect(()=>calculateRecipePlan({...params,batches:[lot,{...lot}]})).toThrow(/Duplicate eligible stock/);
  expect(()=>calculateRecipePlan({...params,netSellingPricePaise:Number.MAX_SAFE_INTEGER})).toThrow(/monetary range/);
  expect(calculateRecipePlan({...params,batches:[lot,{...lot,branchId:'other'}]}).rows[0].stock).toBe(1000);
 });
 it('computes planned gross profit from net revenue and loss-adjusted batch costs',()=>{
  const p=calculateRecipePlan(params);
  expect(p.totalCostPaise).toBe(5000);
  expect(p.grossProfitPaise).toBe(11000);
  expect(p.cost.totalProductionCostPerServingPaise).toBe(625);
  expect(calculateRecipePlan({...params,recipe:{...recipe,approved:false}}).grossProfitPaise).toBeNull();
 });
 it('withholds cost and profit if cost input is missing',()=>{
  const p=calculateRecipePlan({...params,batches:[]});expect(p.complete).toBe(false);expect(p.totalCostPaise).toBeNull();expect(p.grossProfitPaise).toBeNull();
 });
 it('roundtrips a one-row versioned planning template and rejects mismatched version or invalid quantity',()=>{
  const row={recipeId:'r',version:1,servings:8,orderType:'DINE_IN' as const,sizeVariant:'REGULAR' as const,includeOptional:false};
  const csv=exportRecipeWorksheet(row);expect(importRecipeWorksheet(csv,[recipe])).toEqual(row);
  expect(()=>importRecipeWorksheet(csv,[{...recipe,version:2}])).toThrow();
  expect(()=>importRecipeWorksheet(csv.replace(',8,',',0,'),[recipe])).toThrow();
  expect(safeCsvCell('=1+1')).toBe('"\'=1+1"');
 });
});
