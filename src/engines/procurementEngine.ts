import { Ingredient, PurchaseOrder, Supplier, UserRole } from '../types/domain';
import { normalizeUnit } from './unitConversionEngine';

export type SupplierInput = Pick<Supplier,'name'|'phone'|'gstin'|'creditDays'|'category'|'contactPerson'>;
export type PurchaseLine = PurchaseOrder['items'][number];
export const canDraftPurchase = (role: UserRole) => ['SUPER_ADMIN','OWNER','ADMIN','BRANCH_MANAGER','FRANCHISE_OWNER','INVENTORY_MANAGER','PURCHASE_MANAGER'].includes(role);
export const canManageSupplier = (role: UserRole) => ['SUPER_ADMIN','OWNER','ADMIN','BRANCH_MANAGER','PURCHASE_MANAGER'].includes(role);
export const canApprovePurchase = (role: UserRole) => ['SUPER_ADMIN','OWNER','ADMIN','BRANCH_MANAGER','FRANCHISE_OWNER'].includes(role);
export const canCancelPurchase = canApprovePurchase;

export function validateSupplier(input: SupplierInput, existing: Supplier[], id?: string): SupplierInput {
  const name=input.name.trim(),phone=input.phone.trim(),gstin=input.gstin.trim().toUpperCase();
  if (!name || name.length>160) throw Error('Supplier name is required (maximum 160 characters).');
  if (phone && !/^\+?[0-9]{7,15}$/.test(phone.replace(/[ ()-]/g,''))) throw Error('Invalid contact number.');
  if (gstin && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(gstin)) throw Error('Invalid GSTIN format; registration must be verified separately.');
  if (!Number.isInteger(input.creditDays)||input.creditDays<0||input.creditDays>365) throw Error('Credit days must be an integer from 0 to 365.');
  if (existing.some(s=>s.id!==id&&(s.name.trim().toLowerCase()===name.toLowerCase()||(gstin&&s.gstin.toUpperCase()===gstin)))) throw Error('Supplier name or GSTIN already exists.');
  return {name,phone,gstin,creditDays:input.creditDays,category:input.category?.trim()||'',contactPerson:input.contactPerson?.trim()||''};
}
export function createPurchaseDraft(params:{id:string;poNumber:string;branchId:string;actorUid:string;supplierId:string;items:PurchaseLine[];suppliers:Supplier[];ingredients:Ingredient[];now:string}): PurchaseOrder {
  const {id,poNumber,branchId,actorUid,supplierId,items,suppliers,ingredients,now}=params;
  if (!id||!poNumber||!actorUid||!branchId||branchId==='ALL') throw Error('Select a specific authorized branch.');
  if (!suppliers.some(s=>s.id===supplierId&&s.active!==false)) throw Error('Select an active supplier.');
  if (!items.length||items.length>200||new Set(items.map(i=>i.ingredientId)).size!==items.length) throw Error('Add 1–200 unique ingredients.');
  const clean=items.map(i=>{
    const ing=ingredients.find(x=>x.id===i.ingredientId&&x.active!==false);
    if (!ing) throw Error('Active canonical ingredient required.');
    const unit=normalizeUnit(ing.storageUnit||ing.unit);
    if (i.unit && i.unit!==unit) throw Error('Order quantities and rates must use the storage unit.');
    if (!Number.isFinite(i.qty)||i.qty<=0||!Number.isFinite(i.unitCostPaise)||i.unitCostPaise<=0) throw Error('Quantity and cost must be positive.');
    // Match the GRN engine's six-decimal storage-unit precision so a PO can be fully received.
    if (i.qty !== Number(i.qty.toFixed(6))) throw Error('Order quantity supports at most six decimal places in the storage unit.');
    if (!Number.isSafeInteger(Math.round(i.unitCostPaise*10000))) throw Error('Invalid unit cost precision or range.');
    if (!Number.isSafeInteger(Math.round(i.qty*i.unitCostPaise))||Math.round(i.qty*i.unitCostPaise)<=0) throw Error('Invalid order amount.');
    return {ingredientId:i.ingredientId,qty:i.qty,unitCostPaise:i.unitCostPaise,unit,receivedQty:0};
  });
  const totalPaise=clean.reduce((sum,i)=>sum+Math.round(i.qty*i.unitCostPaise),0);
  if (!Number.isSafeInteger(totalPaise)) throw Error('Invalid order total.');
  return {id,poNumber,branchId,createdByUid:actorUid,supplierId,items:clean,totalPaise,status:'DRAFT',createdAt:now};
}
export function transitionPurchase(po: PurchaseOrder, next:'SUBMITTED'|'APPROVED'|'ORDERED'|'CANCELLED', actor:{uid:string;role:UserRole;branchId:string}, now:string, reason=''):PurchaseOrder {
  if (!actor.uid||actor.branchId!==po.branchId) throw Error('Select the authorized order branch.');
  if (next==='SUBMITTED' && po.status==='DRAFT' && canDraftPurchase(actor.role)) return {...po,status:next,updatedAt:now};
  if (next==='APPROVED' && po.status==='SUBMITTED' && canApprovePurchase(actor.role) && po.createdByUid && po.createdByUid!==actor.uid) return {...po,status:next,approvedByUid:actor.uid,updatedAt:now};
  if (next==='ORDERED' && po.status==='APPROVED' && canDraftPurchase(actor.role)) return {...po,status:next,updatedAt:now};
  if (next==='CANCELLED' && ['DRAFT','SUBMITTED','APPROVED','ORDERED'].includes(po.status) && canCancelPurchase(actor.role) && reason.trim() && po.items.every(i=>!i.receivedQty)) return {...po,status:next,cancellationReason:reason.trim(),updatedAt:now};
  throw Error('Invalid status transition, missing cancellation reason, or independent approval required.');
}
export function assertSupplierDeactivatable(id:string, orders:PurchaseOrder[]) {
  if (orders.some(po=>po.supplierId===id && !['RECEIVED','CANCELLED'].includes(po.status))) throw Error('Resolve open purchase orders before deactivating this supplier.');
}
