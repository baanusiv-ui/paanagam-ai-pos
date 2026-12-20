import assert from 'node:assert/strict';
import test from 'node:test';
import catalog from '../desktop/product-images.json' with {type:'json'};
import {productImages} from '../desktop/product-images.mjs';
test('13 SKU and keypad bindings, no unverified image delivery',()=>{
 assert.equal(catalog.length,13);
 for(const field of ['sku','keypad','jpg','png'])assert.equal(new Set(catalog.map(x=>x[field])).size,13);
 for(const item of catalog){
  assert.match(item.png,/^[a-z_]+[.]png$/);
  assert.match(item.jpg,/^[a-z_]+[.]jpg$/);
  assert.deepEqual(productImages(item.sku),{icon:null,imageUrl:''});
 }
 assert.equal(productImages('https://drive.google.com/file').imageUrl,'');
});

import assets from '../desktop/catalogue-assets.json' with {type:'json'};
import drafts from '../catalogue/inactive-drafts.json' with {type:'json'};
import {withOfflineImages} from '../desktop/product-images.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
test('offline catalogue and isolated draft inventory',()=>{
 assert.deepEqual(assets.map(a=>a.sku),catalog.map(c=>c.sku));
 assert.equal(assets.filter(a=>a.icon).length,11);
 for(const a of assets){
  assert.equal(a.publish,false);
  if(!a.icon)continue;
  for(const [path,hash] of [['desktop/icons/'+a.icon,a.iconHash],['catalogue/website/'+a.website,a.jpgHash]]){
   const data=readFileSync(path);
   assert.equal(createHash('sha256').update(data).digest('hex'),hash);
   assert.equal(data.subarray(0,2).toString('hex'),path.endsWith('.png')?'8950':'ffd8');
  }
 }
 assert.deepEqual(drafts.map(d=>d.sku),assets.filter(a=>a.status==='draft').map(a=>a.sku));
 assert.ok(drafts.every(d=>!d.active&&!d.isPublic&&!d.checkoutEnabled&&d.pricePaise===null&&d.recipeId===null&&d.keypad===null));
 const state={products:[{id:'hot_classic'},{id:'hot_lemon'},{id:'hot_ginger'},{id:'hot_lemon',sku:'wrong'}]};
 assert.deepEqual(withOfflineImages(state).products.map(p=>p.imageUrl),['icons/milk_tea_pos.png','icons/lemon_tea_pos.png',undefined,undefined]);
 assert.ok(state.products.every(p=>!p.imageUrl));
});
