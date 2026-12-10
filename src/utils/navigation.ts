import { NAV_GROUPS } from '../i18n/translations';
import { HeldBill, ModuleId, Sale, UserRole } from '../types/domain';
import { canAccessModule } from './rbac';

export const NAVIGABLE_MODULES = new Set<ModuleId>(NAV_GROUPS.flatMap(group => group.items));
export const isNavigableModule = (role: UserRole, id: ModuleId) =>
  NAVIGABLE_MODULES.has(id) && canAccessModule(role, id);

// The shared rehearsal has one report surface and only server-connected modules.
const SHARED_MODULES:ModuleId[]=['pos_billing','orders_kitchen','shift_cash','inventory','procurement','suppliers','production','reports'];
export function rehearsalNavigable(role:UserRole,id:ModuleId){
 return SHARED_MODULES.includes(id)&&isNavigableModule(role,id)
  &&(id!=='reports'||['OWNER','SUPER_ADMIN','ADMIN','FRANCHISE_OWNER','BRANCH_MANAGER','ACCOUNTANT','AUDITOR'].includes(role))
  &&(id!=='orders_kitchen'||['OWNER','SUPER_ADMIN','ADMIN','FRANCHISE_OWNER','BRANCH_MANAGER'].includes(role));
}
export function rehearsalQuickModules(role:UserRole){
 return [...new Set([...getQuickModules(role),...SHARED_MODULES])].filter(id=>rehearsalNavigable(role,id)).slice(0,4);
}

export const canSelectAllBranches = (role: UserRole) =>
  ['OWNER', 'SUPER_ADMIN', 'ACCOUNTANT', 'AUDITOR'].includes(role);

export function getQuickModules(role: UserRole): ModuleId[] {
  const preferred: ModuleId[] =
    role === 'CASHIER' ? ['pos_billing', 'orders_kitchen', 'shift_cash', 'petty_cash'] :
    role === 'INVENTORY_MANAGER' || role === 'PURCHASE_MANAGER' ? ['inventory', 'procurement', 'suppliers', 'recipes_production'] :
    role === 'KITCHEN_STAFF' ? ['production', 'recipes_production', 'orders_kitchen'] :
    role === 'ACCOUNTANT' || role === 'AUDITOR' ? ['finance_accounting', 'bank_reconciliation', 'reports', 'executive_dashboard'] :
    ['executive_dashboard', 'pos_billing', 'inventory', 'reports'];
  return [...new Set([...preferred, ...NAVIGABLE_MODULES])].filter(id => isNavigableModule(role, id)).slice(0, 4);
}

export const effectiveBranch = (role: UserRole, userBranchId: string, selectedBranchId: string) => canSelectAllBranches(role) ? selectedBranchId : userBranchId;
export const canReviewIncomingOrders = (role: UserRole) => canAccessModule(role, 'orders_kitchen') && canAccessModule(role, 'pos_billing');
export const canViewBillRecords = (role: UserRole) => canAccessModule(role, 'pos_billing') || ['ACCOUNTANT','AUDITOR'].includes(role);
export const canRecordFoodSafety = (role: UserRole) => canAccessModule(role, 'orders_kitchen') && !['AUDITOR','CUSTOMER'].includes(role);
export function branchRecords<T extends { branchId: string }>(rows: T[], role: UserRole, userBranchId: string, selectedBranchId: string): T[] {
  const branch = effectiveBranch(role, userBranchId, selectedBranchId);
  return rows.filter(row => branch === 'ALL' || row.branchId === branch);
}
export function visibleSales(sales: Sale[], role: UserRole, userBranchId: string, selectedBranchId: string, uid: string): Sale[] {
  if (!canViewBillRecords(role)) return [];
  return branchRecords(sales, role, userBranchId, selectedBranchId).filter(s => role !== 'CASHIER' || s.cashierUid === uid);
}

export function istDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
  return ['year','month','day'].map(type => parts.find(p => p.type === type)?.value || '').join('-');
}

// Held carts are local to the original operator and concrete branch. Legacy carts without
// provenance are preserved but cannot be silently resumed in a different outlet.
export function visibleHeldBills(rows:HeldBill[],role:UserRole,userBranchId:string,selectedBranchId:string,uid:string):HeldBill[]{
 const branch=effectiveBranch(role,userBranchId,selectedBranchId);
 if(!uid||!branch||branch==='ALL'||!canAccessModule(role,'pos_billing'))return [];
 return rows.filter(h=>h.branchId===branch&&h.createdByUid===uid);
}
