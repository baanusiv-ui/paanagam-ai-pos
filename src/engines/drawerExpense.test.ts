import { expect, it } from 'vitest';
import { closeShiftBlind } from './shiftEngine';
import type { Shift, Sale } from '../types/domain';

function reconcile(drawerExpensePaise?: number) {
  return closeShiftBlind({
    shift: { id:'s', openingCashPaise:0, openingPettyCashPaise:0, drawerExpensePaise } as Shift,
    salesInShift:[{shiftId:'s',paymentStatus:'PAID',paymentSplits:[{method:'CASH',amountPaise:15000}]} as Sale],
    pettyExpensesInShift:[], configuredPettyFloatPaise:0, countedPettyCashPaise:0,
    denominations:{500:0,200:0,100:0,50:0,20:3,10:0,coinsPaise:0}
  });
}
it('subtracts linked drawer expense once and leaves petty cash unchanged',()=>{
  expect(reconcile(9000)).toMatchObject({cashVariancePaise:0,pettyCashVariancePaise:0,closedShift:{expectedSalesCashPaise:6000}});
  expect(reconcile().cashVariancePaise).toBe(-9000);
  expect(()=>reconcile(-1)).toThrow();
});
