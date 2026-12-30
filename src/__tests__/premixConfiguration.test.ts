import {it,expect} from 'vitest';
import {validatePremixConfig,validPremixPreview} from '../../supabase-runtime/premix-fifo-preview.mjs';
import {validateBomReferences} from '../../supabase-runtime/bom-draft-save.mjs';
import {isPreviewReadOnlyAllowed} from '../../supabase-runtime/cors.mjs';

const masters=[
 {id:'coffee',name:'Coffee powder',unit:'g',active:true},
 {id:'water',name:'Water',unit:'ml',active:true},
 {id:'out',name:'Coffee Decoction',unit:'ml',defaultClassification:'SEMI_FINISHED',active:true,semiFinishedRecipeId:'r'}
];
const config={outputId:'out',version:1,batchSizeQty:800,expectedYieldQty:800,unit:'ml',shelfLifeDays:2,lines:[{ingredientId:'coffee',quantity:250,unit:'g'},{ingredientId:'water',quantity:1250,unit:'ml'}]};
it('rejects stale, duplicate, nested and incompatible configurations',()=>{
 expect(()=>validatePremixConfig({...config,shelfLifeDays:3},masters,[])).toThrow();
 expect(validatePremixConfig(config,masters,[])).toEqual(config);
 expect(()=>validatePremixConfig(config,masters,[{semiFinishedIngredientId:'out',version:1}])).toThrow();
 expect(()=>validatePremixConfig(config,[...masters,masters[2]],[])).toThrow();
 for(const line of [config.lines[0],{ingredientId:'out',quantity:1,unit:'ml'},{ingredientId:'water',quantity:1,unit:'kg'}])
  expect(()=>validatePremixConfig({...config,lines:[config.lines[0],line]},masters,[])).toThrow();
});
it('requires approved direct raw production for finished BOM linkage',()=>{
 const r={id:'r',targetType:'SEMI_FINISHED',semiFinishedIngredientId:'out',approved:true,version:1,batchSizeUnit:'ml',ingredients:config.lines};
 const productId='test_generic_drink';
 const check=()=>validateBomReferences([{productId,version:1,lines:[{ingredientId:'out',quantity:30,unit:'ml'}]}],[{id:productId}],masters,[r]);
 expect(check).not.toThrow();
 r.approved=false;expect(check).toThrow();
 r.approved=true;r.ingredients=[{ingredientId:'out',quantity:1,unit:'ml'}];expect(check).toThrow();
});
it('isolates preview requests from stock and configuration writes',()=>{
 const q={batchId:'coffee',revision:'a'.repeat(64),actualYieldQty:800,yieldUnit:'ml'};
 expect(validPremixPreview(q)).toBe(true);
 expect(validPremixPreview({...q,actualYieldGrams:800})).toBe(false);
 expect(validPremixPreview({...q,post:true})).toBe(false);
 expect(isPreviewReadOnlyAllowed('POST','/owner-admin',{op:'savePremixConfig'})).toBe(false);
});

it('requires all three approved ingredients per 90 ml Filter Coffee serving',()=>{
 const productId='prod_filter_kaapi';
 const ingredients=[...masters,{id:'m',name:'Milk',unit:'l',active:true},{id:'s',name:'Sugar',unit:'g',active:true}];
 const producer={id:'r',targetType:'SEMI_FINISHED',semiFinishedIngredientId:'out',approved:true,version:1,batchSizeUnit:'ml',ingredients:config.lines};
 const lines=[{ingredientId:'out',quantity:20,unit:'ml'},{ingredientId:'m',quantity:0.07,unit:'l'},{ingredientId:'s',quantity:5,unit:'g'}];
 const check=(items:typeof lines)=>validateBomReferences([{productId,version:1,yieldPortions:1,lines:items}],[{id:productId,pricePaise:2000}],ingredients,[producer]);
 expect(()=>check(lines)).not.toThrow();
 expect(()=>check(lines.map(l=>l.ingredientId==='out'?{...l,quantity:30}:l))).toThrow('Check approved Filter Coffee quantity: coffee decoction');
 for(const line of lines)expect(()=>check(lines.filter(l=>l!==line))).toThrow();
 expect(()=>check(lines.map(l=>({...l,quantity:l.quantity*2})))).toThrow();
});
