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
