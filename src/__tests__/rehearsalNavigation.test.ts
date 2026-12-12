import {describe,it,expect} from 'vitest';
import {rehearsalNavigable,rehearsalQuickModules} from '../utils/navigation';
describe('Shared rehearsal navigation',()=>{
 it('excludes legacy and duplicate financial surfaces',()=>{
  for(const id of ['executive_dashboard','finance_accounting','recipes_production','petty_cash','bank_reconciliation','marketing_intelligence'] as const)expect(rehearsalNavigable('OWNER',id)).toBe(false);
  expect(rehearsalNavigable('OWNER','reports')).toBe(true);
  expect(rehearsalQuickModules('CASHIER')).toEqual(['pos_billing','shift_cash']);
  expect(rehearsalQuickModules('KITCHEN_STAFF')).toEqual(['production']);
  expect(rehearsalNavigable('PURCHASE_MANAGER','reports')).toBe(false);
  expect(rehearsalNavigable('CASHIER','procurement')).toBe(false);
 });
});
