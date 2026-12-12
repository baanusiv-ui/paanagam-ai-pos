import {describe,it,expect} from 'vitest';
import {Product} from '../types/domain';
import {planBillAdjustment,assertIndependentAdjustmentApproval} from '../engines/billAdjustmentEngine';
const p:Product={id:'p',sku:'p',barcode:'',name:'Item',tamilName:'',category:'Food',pricePaise:10500,taxRatePercent:5,taxInclusive:true,packagingCostPaise:0,description:'',allergens:[],isVeg:true,available:true,department:'KITCHEN',modifiers:[]};
const lines=[{product:p,qty:1,selectedModifiers:[]},{product:{...p,id:'q',pricePaise:10000,taxRatePercent:18,taxInclusive:false},qty:1,selectedModifiers:[]}];
describe('Bill adjustment planning',()=>{
 it('allocates exact fixed paise across mixed tax rates and reconciles line sums',()=>{
  const r=planBillAdjustment(lines,{kind:'FIXED',amountPaise:1001,reason:'Approved promotion'});
  expect(r.originalSubtotalPaise).toBe(20000);
  expect(r.lines.reduce((s,l)=>s+l.discountPaise,0)).toBe(1001);
  expect(r.lines.reduce((s,l)=>s+l.totalPaise,0)).toBe(r.totalPaise);
  expect(r.totalPaise).toBe(20000-1001+r.taxPaise!);
 });
 it('requires reason and blocks negative, excess and full-discount checkout',()=>{
  expect(()=>planBillAdjustment(lines,{kind:'FIXED',amountPaise:-1,reason:'x'})).toThrow();
  expect(()=>planBillAdjustment(lines,{kind:'FIXED',amountPaise:20000,reason:'x'})).toThrow();
  expect(()=>planBillAdjustment(lines,{kind:'FIXED',amountPaise:100,reason:''})).toThrow();
 });
 it('does not invent tax or payable totals for complimentary issues',()=>{
  const r=planBillAdjustment(lines,{kind:'COMPLIMENTARY',reason:'Staff tasting'});
  expect(r.requiresTaxReview).toBe(true);expect(r.taxPaise).toBeNull();expect(r.totalPaise).toBeNull();
 });
 it('requires independent branch-scoped reviewer with approval role',()=>{
  const requester={uid:'cashier',role:'CASHIER' as const,branchId:'b'},reviewer={uid:'manager',role:'BRANCH_MANAGER' as const,branchId:'b'};
  expect(()=>assertIndependentAdjustmentApproval(requester,reviewer)).not.toThrow();
  expect(()=>assertIndependentAdjustmentApproval(requester,{...reviewer,uid:requester.uid})).toThrow();
  expect(()=>assertIndependentAdjustmentApproval(requester,{...reviewer,branchId:'x'})).toThrow();
  expect(()=>assertIndependentAdjustmentApproval(requester,{...reviewer,role:'CASHIER'})).toThrow();
 });
});
