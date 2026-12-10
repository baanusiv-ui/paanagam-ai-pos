import {describe,it,expect} from 'vitest';
import {initializeApp,deleteApp} from 'firebase-admin/app';
import {getFirestore} from 'firebase-admin/firestore';
import {PosProcurementRepository,applyProcurementCommand} from '../services/posProcurementRepository';
import {PosStockAuditRepository} from '../services/posStockAuditRepository';
import {reconcileInventoryBaseline} from '../services/posInventoryBaseline';
import {istDateKey} from '../utils/navigation';
import type {Ingredient,PurchaseBatch} from '../types/domain';
describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('Shared inventory atomic posting rehearsal',()=>{
 it('posts approved GRN and counted shortage once across repository instances',async()=>{
  const suffix=crypto.randomUUID(),app=initializeApp({projectId:'demo-pos-posting'},'posting-'+suffix),db=getFirestore(app);
  const branchId='b-'+suffix,buyer={uid:'buyer-'+suffix,role:'PURCHASE_MANAGER' as const,branchId},manager={uid:'manager-'+suffix,role:'BRANCH_MANAGER' as const,branchId},receiver={uid:'receiver-'+suffix,role:'INVENTORY_MANAGER' as const,branchId};
  const i:Ingredient={id:'i-'+suffix,name:'Bread',tamilName:'',unit:'nos',category:'food',perishable:false,reorderLevel:1,safetyStock:1};
  const root=db.collection('posInventory').doc(branchId),pr=db.collection('posProcurement').doc(branchId),now=new Date().toISOString(),day=istDateKey(now);
  try{
   for(const a of [buyer,manager,receiver])await db.collection('users').doc(a.uid).set({...a,active:true});
   await db.collection('branches').doc(branchId).set({active:true});
   await db.collection('ingredients').doc(i.id).set(i);
   const master=(await db.collection('ingredients').get()).docs.map(d=>({...d.data(),id:d.id} as Ingredient));
   const base=reconcileInventoryBaseline(branchId,master,[]);
   await root.set({...base,branchId,state:'RECONCILED_READ_ONLY',sourceRevision:'fixture',preparedBy:buyer.uid,verifiedBy:manager.uid,legacyWritesFrozen:true});
   let state=applyProcurementCommand({suppliers:[],orders:[],revision:0},{kind:'SAVE_SUPPLIER',input:{name:'Test supplier',phone:'',gstin:'',creditDays:0,category:'',contactPerson:''}},buyer,[i],'s-'+suffix,now).state;
   const supplierId=state.suppliers[0].id,poId='p-'+suffix,reviewId='r-'+suffix;
   state=applyProcurementCommand(state,{kind:'CREATE_PO',supplierId,items:[{ingredientId:i.id,qty:10,unitCostPaise:600}]},buyer,[i],poId,now).state;
   for(const next of ['SUBMITTED','APPROVED','ORDERED'])state=applyProcurementCommand(state,{kind:'TRANSITION_PO',id:poId,next},next==='APPROVED'?manager:buyer,[i],'x',now).state;
   state=applyProcurementCommand(state,{kind:'SUBMIT_RECEIPT_REVIEW',poId,input:{invoiceNumber:'INV-'+suffix,invoiceDate:day,invoiceTotalPaise:3600,taxTreatment:'NON_RECOVERABLE',lines:[{ingredientId:i.id,qty:6,netPaise:3600,cgstPaise:0,sgstPaise:0,igstPaise:0,batchCode:'B1'}]}},receiver,[i],reviewId,now).state;
   state=applyProcurementCommand(state,{kind:'REVIEW_RECEIPT',id:reviewId,decision:'APPROVE'},manager,[i],'x',now).state;
   await pr.set(state);
   const a=new PosProcurementRepository(db),b=new PosProcurementRepository(db),key=crypto.randomUUID();
   const results=await Promise.all([a.postApprovedReceipt(manager,key,reviewId),b.postApprovedReceipt(manager,key,reviewId)]);
   expect(results.filter(r=>r.deduplicated)).toHaveLength(1);
   const posted=(await pr.get()).data()!;
   expect(posted.orders[0].status).toBe('PARTIALLY_RECEIVED');expect(posted.suppliers[0].outstandingPaise).toBe(3600);
   expect((await root.collection('lots').get()).size).toBe(1);expect((await root.get()).data()?.valuePaise).toBe(3600);
   const audit=new PosStockAuditRepository(db),draft=await audit.execute(receiver,crypto.randomUUID(),{kind:'START'});
   await audit.execute(receiver,crypto.randomUUID(),{kind:'SUBMIT',id:draft.id,counts:[{ingredientId:i.id,countedQty:4,reason:'Missing'}]});
   await audit.execute(manager,crypto.randomUUID(),{kind:'APPROVE',id:draft.id});
   const k=crypto.randomUUID(),r=await Promise.all([audit.postApprovedAudit(manager,k,draft.id),new PosStockAuditRepository(db).postApprovedAudit(manager,k,draft.id)]);
   expect(r.filter(x=>x.deduplicated)).toHaveLength(1);
   expect((await root.get()).data()?.valuePaise).toBe(2400);
   const lot=(await root.collection('lots').get()).docs[0].data() as PurchaseBatch;
   expect(lot.remainingQty).toBe(4);expect((await root.collection('journals').get()).size).toBe(2);
   await expect(a.postApprovedReceipt(manager,crypto.randomUUID(),reviewId)).rejects.toThrow();
   await expect(audit.postApprovedAudit(manager,crypto.randomUUID(),draft.id)).rejects.toThrow();
  }finally{
   await db.recursiveDelete(root);await db.recursiveDelete(pr);
   for(const a of [buyer,manager,receiver])await db.collection('users').doc(a.uid).delete();
   await db.collection('branches').doc(branchId).delete();await db.collection('ingredients').doc(i.id).delete();
   const claims=await db.collection('posReceiptInvoiceClaims').where('branchId','==',branchId).get();
   for(const d of claims.docs)await d.ref.delete();await deleteApp(app);
  }
 },60000);
});
