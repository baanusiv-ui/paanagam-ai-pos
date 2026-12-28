import {describe,expect,it} from 'vitest';
import {projectStockAvailability} from './stockAvailability';
import type {Ingredient,PurchaseBatch} from '../types/domain';
const branch='branch_valayapatty';
const ingredient={id:'milk',name:'Milk',storageUnit:'ml',unit:'ml'} as Ingredient;
const lot=(o:Partial<PurchaseBatch>)=>({ingredientId:'milk',branchId:branch,remainingQty:1000,status:'ACTIVE',receivedAt:'2026-12-25T06:00:00+05:30',...o} as PurchaseBatch);
describe('read-only physical ledger availability',()=>{
 it('separates expired and quarantined recorded stock from usable quantity',()=>{
  const lots=[lot({remainingQty:950,expiryDate:'2026-12-26'}),lot({expiryDate:'2026-12-31'}),lot({remainingQty:100,status:'QUARANTINED'}),lot({remainingQty:999,branchId:'foreign'}),lot({remainingQty:0})];
  const before=JSON.stringify(lots);
  expect(projectStockAvailability([ingredient],lots,branch,'2026-12-28T07:00:00+05:30')).toEqual([{id:'milk',name:'Milk',unit:'ml',quantity:1000,recordedQuantity:2050,expiredQuantity:950,unavailableQuantity:1050}]);
  expect(JSON.stringify(lots)).toBe(before);
 });
 it('uses exact expiry timestamps on the last day, not a date-only estimate',()=>{
  const lots=[lot({expiryDate:'2026-12-27',expiresAt:'2026-12-27T10:30:00+05:30'})];
  expect(projectStockAvailability([ingredient],lots,branch,'2026-12-27T10:29:59+05:30')[0].quantity).toBe(1000);
  expect(projectStockAvailability([ingredient],lots,branch,'2026-12-27T10:30:00+05:30')[0]).toMatchObject({quantity:0,expiredQuantity:1000,recordedQuantity:1000});
  expect(projectStockAvailability([ingredient],[lot({expiryDate:'2026-12-27',expiresAt:'invalid'})],branch,'2026-12-27T10:30:00+05:30')[0]).toMatchObject({quantity:0,expiredQuantity:0,unavailableQuantity:1000});
  expect(()=>projectStockAvailability([ingredient],lots,branch,'2026-12-27')).toThrow();
 });
});
