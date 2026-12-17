import {expect,it,vi} from 'vitest';
import {canPurchase,purchase} from './outletPurchasing';
import {transitionPurchase} from '../engines/procurementEngine';
import type {PurchaseOrder} from '../types/domain';

it('keeps purchases scoped to verified purchasing roles and blocks self approval',async()=>{
 const branchId='branch_valayapatty';
 const owner={ok:true,aal:'aal2',role:'OWNER' as const,userId:'actor',organizationId:'paanagam',outletId:branchId};
 const query=vi.fn();
 for(const change of [{aal:'aal1'},{ok:false},{role:'CASHIER' as const},{outletId:'ALL'},{organizationId:'other'}]){
  await expect(purchase(query,{...owner,...change},{op:'submit',revision:0})).rejects.toThrow();
 }
 expect(query).not.toHaveBeenCalled();
 const inventory={...owner,role:'INVENTORY_MANAGER' as const};
 expect(canPurchase(inventory,'submit')).toBe(true);
 expect(canPurchase({...inventory,aal:'aal1'},'submit')).toBe(true);
 expect(canPurchase({...inventory,aal:'unknown'},'submit')).toBe(false);
 expect(canPurchase({...inventory,aal:'aal1'},'approve')).toBe(false);
 expect(canPurchase({...owner,role:'BRANCH_MANAGER',aal:'aal1'},'approve')).toBe(false);
 for(const op of ['approve','order','supplier','cancel'])expect(canPurchase(inventory,op)).toBe(false);
 expect(canPurchase({...owner,role:'BRANCH_MANAGER'},'approve')).toBe(true);
 expect(()=>transitionPurchase({branchId,createdByUid:owner.userId,status:'SUBMITTED'} as PurchaseOrder,
  'APPROVED',{uid:owner.userId,role:owner.role,branchId},new Date().toISOString())).toThrow();
});
