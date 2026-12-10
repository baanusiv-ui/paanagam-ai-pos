import { NAV_GROUPS } from '../i18n/translations';
import { ModuleId, Sale, UserRole } from '../types/domain';
import { canAccessModule } from './rbac';

export const NAVIGABLE_MODULES = new Set<ModuleId>(NAV_GROUPS.flatMap(group => group.items));
export const isNavigableModule = (role: UserRole, id: ModuleId) =>
  NAVIGABLE_MODULES.has(id) && canAccessModule(role, id);

export const canSelectAllBranches = (role: UserRole) =>
  ['OWNER', 'SUPER_ADMIN', 'ACCOUNTANT', 'AUDITOR'].includes(role);

export function getQuickModules(role: UserRole): ModuleId[] {
  const preferred: ModuleId[] =
    role === 'CASHIER' ? ['pos_billing', 'orders_kitchen', 'shift_cash', 'petty_cash'] :
    role === 'INVENTORY_MANAGER' || role === 'PURCHASE_MANAGER' ? ['inventory', 'procurement', 'suppliers', 'recipes_production'] :
    role === 'KITCHEN_STAFF' ? ['recipes_production', 'orders_kitchen'] :
    role === 'ACCOUNTANT' || role === 'AUDITOR' ? ['finance_accounting', 'bank_reconciliation', 'reports', 'executive_dashboard'] :
    ['executive_dashboard', 'pos_billing', 'inventory', 'reports'];
  return [...new Set([...preferred, ...NAVIGABLE_MODULES])].filter(id => isNavigableModule(role, id)).slice(0, 4);
}

export function visibleSales(sales: Sale[], role: UserRole, userBranchId: string, selectedBranchId: string, uid: string): Sale[] {
  const branch = canSelectAllBranches(role) ? selectedBranchId : userBranchId;
  return sales.filter(s => (branch === 'ALL' || s.branchId === branch) && (role !== 'CASHIER' || s.cashierUid === uid));
}

export function istDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  return ['year','month','day'].map(type => parts.find(p => p.type === type)?.value || '').join('-');
}
