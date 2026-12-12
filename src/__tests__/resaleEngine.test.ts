import {describe,it,expect} from 'vitest';
import {Ingredient,Supplier,PurchaseBatch} from '../types/domain';
import {createResaleDraft,previewResale} from '../engines/resaleEngine';
const ing:Ingredient={id:'i',name:'Packaged item',tamilName:'',unit:'nos',category:'food',defaultClassification:'PURCHASED_FINISHED',supplierId:'s',perishable:false,reorderLevel:1,safetyStock:1};
const s:Supplier={id:'s',name:'Vendor',gstin:'',phone:'',creditDays:0,qualityRating:0,onTimePercent:0,outstandingPaise:0};
const input={name:'Packaged item',tamilName:'',sku:'SKU1',barcode:'',category:'Snacks',ingredientId:'i',supplierId:'s',storageQtyPerSale:1,pricePaise:2000,taxRatePercent:0,taxInclusive:true,isVeg:true};
const batch:PurchaseBatch={id:'b1',branchId:'b',ingredientId:'i',supplierId:'s',batchCode:'L',initialQty:10,remainingQty:10,unitCostPaise:800,receivedAt:'2026-12-09'};
describe('Resale drafts and stock preview',()=>{
 it('validates purchased ingredient, supplier and unique SKU; never activates a draft',()=>{
  const d=createResaleDraft(input,[],[ing],[s],'p','b');expect(d.product.available).toBe(false);expect(d.product.recipeId).toBeUndefined();
  expect(()=>createResaleDraft(input,[d.product],[ing],[s],'p2','b')).toThrow();
  expect(()=>createResaleDraft(input,[],[{...ing,defaultClassification:'RAW_MATERIAL'}],[s],'p','b')).toThrow();
  expect(()=>createResaleDraft(input,[],[ing],[{...s,active:false}],'p','b')).toThrow();
 });
 it('uses only matching eligible branch/supplier lots and does not mutate stock',()=>{
  const d=createResaleDraft(input,[],[ing],[s],'p','b');
  const rows=[batch,{...batch,id:'other',branchId:'other'},{...batch,id:'expired',expiryDate:'2026-12-09'},{...batch,id:'supplier2',supplierId:'other'}];
  const p=previewResale(d,rows,[ing],2,'2026-12-10');
  expect(p.availableUnits).toBe(10);expect(p.costPaise).toBe(1600);expect(p.marginBeforeOtherCostsPaise).toBe(2400);expect(batch.remainingQty).toBe(10);
  expect(previewResale(d,rows,[ing],11,'2026-12-10').costPaise).toBeNull();
  expect(previewResale(d,[{...batch,unitCostPaise:0}],[ing],1,'2026-12-10').costPaise).toBeNull();
  const uncosted={...batch,id:'uncosted',receivedAt:'2026-12-08',unitCostPaise:0};
  expect(previewResale(d,[batch,uncosted],[ing],1,'2026-12-10')).toMatchObject({verified:false,costPaise:null,availableUnits:20,allocations:[]});
  expect(uncosted.remainingQty).toBe(10);
 });
});
