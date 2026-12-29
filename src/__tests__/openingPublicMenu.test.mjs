import {expect,it,vi} from 'vitest';
import {publicOpeningRows,mountPublicIntegrations} from '../../supabase-runtime/public-integrations.mjs';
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

it('projects the approved photo by canonical ID regardless of legacy SKU',async()=>{
 const handlers=new Map();
 const app={get:(path,handler)=>handlers.set(path,handler)};
 const client={query:vi.fn(async()=>({rows:[
  {id:'prod_filter_kaapi',body:{name:'Filter Coffee',sku:'PNG-002'}},
  {id:'another_product',body:{name:'Other',sku:'prod_filter_kaapi'}}
 ]})),release:vi.fn()};
 mountPublicIntegrations(app,{connect:async()=>client},{},{POS_PUBLIC_MENU_ENABLED:'1'});
 const response={set:vi.fn().mockReturnThis(),json:vi.fn(),sendStatus:vi.fn()};
 await handlers.get('/api/v1/public-menu')({get:()=>undefined},response);
 expect(response.json).toHaveBeenCalledWith(expect.objectContaining({status:'ok',menu:[
  expect.objectContaining({id:'prod_filter_kaapi',imageUrl:'https://96degree.co.in/images/menu/filter_coffee_web.jpg'}),
  expect.objectContaining({id:'another_product',imageUrl:''})
 ]}));
 expect(client.release).toHaveBeenCalled();
});
