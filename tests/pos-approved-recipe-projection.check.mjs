import test from 'node:test';
import assert from 'node:assert/strict';
import {projectApprovedRecipeCosting as project} from '../src/services/pos-approved-recipe-projection.mjs';
const ingredient={id:'milk',active:true,unit:'ml',costStatus:'VERIFIED_GRN',pricePerStorageUnitPaise:6.5,supplierId:'private-supplier'};
const line={ingredientId:'milk',qtyPerBatch:90,unit:'ml',prepLossPercent:0,cookLossPercent:0};
const recipe={id:'recipe',productId:'tea',targetType:'FINISHED_PRODUCT',approved:true,version:1,yieldPortions:1,ingredients:[line],prepInstructions:'private'};
test('projection shares only approved narrow master fields, not raw supplier or prep data',()=>{
 const p=project([recipe],[ingredient]);assert.equal(p[0].state,'master_rates_available');assert.equal(p[0].recipe.lines[0].ratePaisePerStorageUnit,6.5);assert.equal(p[0].recipe.costBasis,'current_pos_master_not_historical_fifo');assert.ok(!JSON.stringify(p).includes('private'));assert.deepEqual(project([{...recipe,approved:false}],[ingredient]),[]);
});
test('unknown or estimated cost remains null; zero is preserved only when explicitly verified',()=>{
 for(const patch of [{costStatus:'ESTIMATED_FROM_SOP'},{pricePerStorageUnitPaise:undefined},{pricePerStorageUnitPaise:-1}]){const p=project([recipe],[{...ingredient,...patch}])[0];assert.equal(p.state,'incomplete');assert.equal(p.recipe.lines[0].ratePaisePerStorageUnit,null);}
 assert.equal(project([recipe],[{...ingredient,pricePerStorageUnitPaise:0}])[0].recipe.lines[0].ratePaisePerStorageUnit,0);
});
test('duplicates and unresolved conditional recipes cannot silently be treated as complete',()=>{
 assert.throws(()=>project([recipe],[ingredient,ingredient]));assert.throws(()=>project([recipe,recipe],[ingredient]));assert.equal(project([recipe,{...recipe,id:'other'}],[ingredient])[0].state,'ambiguous_recipe');
 for(const patch of [{isOptional:true},{lineType:'SEMI_FINISHED'},{qtyPerBatch:0},{unit:'unmapped'},{prepLossPercent:100}])assert.equal(project([{...recipe,ingredients:[{...line,...patch}]}],[ingredient])[0].state,'incomplete');
 assert.equal(project([{...recipe,orderTypePackaging:{TAKEAWAY:[line]}}],[ingredient])[0].state,'incomplete');
 assert.equal(project([{...recipe,yieldPortions:0}],[ingredient])[0].state,'invalid_recipe');
});
