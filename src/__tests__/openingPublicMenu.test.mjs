import {expect,it,vi} from 'vitest';
import {publicOpeningRows} from '../../supabase-runtime/public-integrations.mjs';
import {openingProducts} from '../services/openingBook.ts';
vi.mock('../services/openingBook.ts',()=>({openingProducts:vi.fn()}));

it('does not infer public visibility from cashier availability',async()=>{
 const client={query:vi.fn()};
 expect(await publicOpeningRows(client,undefined)).toEqual([]);
 await expect(publicOpeningRows(client,'hot_a,hot_a')).rejects.toThrow();
 await expect(publicOpeningRows(client,'*')).rejects.toThrow();
 expect(client.query).not.toHaveBeenCalled();
});

it('requires selection, book readiness and visibility without leaking recipe or price',async()=>{
 const client={query:async()=>({rows:[
  {collection_path:'posInventory/branch_valayapatty/settings',document_id:'display_menu',body:{version:1,hiddenProductIds:['hot_hidden']}}
 ]})};
 openingProducts.mockReturnValue(['hot_tea','hot_missing','hot_hidden','hot_private'].map(id=>({
  id,sku:id,name:'Tea',category:'Hot',available:id!=='hot_missing',isVeg:true,pricePaise:2000,recipeId:'internal'
 })));
 expect(await publicOpeningRows(client,'hot_tea,hot_missing,hot_hidden')).toEqual([
  {id:'hot_tea',body:{sku:'hot_tea',name:'Tea',category:'Hot',isVeg:true}}
 ]);
});
