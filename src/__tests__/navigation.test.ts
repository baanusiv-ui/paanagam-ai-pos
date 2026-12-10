import { describe, it, expect } from 'vitest';
import { getQuickModules, isNavigableModule, istDateKey, NAVIGABLE_MODULES, visibleSales, canReviewIncomingOrders, canRecordFoodSafety, branchRecords, visibleHeldBills } from '../utils/navigation';
import { UserRole, Sale, HeldBill } from '../types/domain';

describe('POS navigation wiring', () => {
  it('only offers active authorized workspaces for every role', () => {
    const roles: UserRole[] = ['SUPER_ADMIN','OWNER','ADMIN','FRANCHISE_OWNER','BRANCH_MANAGER','ACCOUNTANT','INVENTORY_MANAGER','PURCHASE_MANAGER','MARKETING_MANAGER','CASHIER','KITCHEN_STAFF','HOUSEKEEPING_STAFF','MAINTENANCE_STAFF','AUDITOR','CUSTOMER'];
    for (const role of roles) {
      const ids = getQuickModules(role);
      expect(ids.length).toBeLessThanOrEqual(4);
      expect(new Set(ids).size).toBe(ids.length);
      expect(ids.every(id => isNavigableModule(role, id))).toBe(true);
    }
    expect(getQuickModules('CASHIER')[0]).toBe('pos_billing');
    expect(getQuickModules('CASHIER')).not.toContain('executive_dashboard');
    expect(getQuickModules('CUSTOMER')).toEqual(['customers_loyalty']);
    expect(NAVIGABLE_MODULES.has('executive_dashboard')).toBe(true);
    expect(getQuickModules('KITCHEN_STAFF')[0]).toBe('production');
    expect(isNavigableModule('CASHIER','production')).toBe(false);
    expect(isNavigableModule('INVENTORY_MANAGER','production')).toBe(true);
    expect(canReviewIncomingOrders('KITCHEN_STAFF')).toBe(false);
    expect(canRecordFoodSafety('KITCHEN_STAFF')).toBe(true);
  });
  it('uses IST calendar dates across midnight', () => {
    expect(istDateKey('2026-12-09T18:29:59Z')).toBe('2026-12-09');
    expect(istDateKey('2026-12-09T18:30:00Z')).toBe('2026-12-10');
    expect(istDateKey('invalid')).toBe('');
  });
  it('limits bill lookup to the branch and cashier', () => {
    const rows = [{ id:'a', branchId:'b1', cashierUid:'u1' }, { id:'b', branchId:'b1', cashierUid:'u2' }, { id:'c', branchId:'b2', cashierUid:'u1' }] as Sale[];
    expect(visibleSales(rows,'CASHIER','b1','ALL','u1').map(s=>s.id)).toEqual(['a']);
    expect(visibleSales(rows,'BRANCH_MANAGER','b1','ALL','u1').map(s=>s.id)).toEqual(['a','b']);
    expect(visibleSales(rows,'OWNER','b1','ALL','u1')).toHaveLength(3);
    expect(visibleSales(rows,'KITCHEN_STAFF','b1','ALL','u1')).toEqual([]);
    expect(branchRecords(rows,'CASHIER','b1','ALL')).toHaveLength(2);
  });
});

describe('held cart isolation',()=>{
 it('does not expose another operator, outlet or legacy unscoped cart',()=>{
 const rows=[{id:'a',branchId:'b1',createdByUid:'u1'},{id:'b',branchId:'b1',createdByUid:'u2'},{id:'c',branchId:'b2',createdByUid:'u1'},{id:'legacy',createdByUid:'u1'}] as HeldBill[];
 expect(visibleHeldBills(rows,'CASHIER','b1','ALL','u1').map(h=>h.id)).toEqual(['a']);
 expect(visibleHeldBills(rows,'OWNER','b1','ALL','u1')).toEqual([]);
 expect(visibleHeldBills(rows,'OWNER','b1','b2','u1').map(h=>h.id)).toEqual(['c']);
 expect(visibleHeldBills(rows,'KITCHEN_STAFF','b1','b1','u1')).toEqual([]);
 });
});
