import {describe,it,expect} from 'vitest';
import {applyProcurementCommand,authorizeProcurement,PosProcurementRepository} from '../services/posProcurementRepository';
import {createFirestoreOutboxClient} from '../services/firestoreWhatsAppOutbox';
import type {Ingredient} from '../types/domain';
const buyer={uid:'buyer',role:'PURCHASE_MANAGER' as const,branchId:'b'},manager={uid:'manager',role:'BRANCH_MANAGER' as const,branchId:'b'};
const input={name:'Test supplier',phone:'',gstin:'',creditDays:0,category:'',contactPerson:''},now='2026-12-10T00:00:00Z';
const ing:Ingredient={id:'i',name:'Milk',tamilName:'',unit:'ml',category:'dairy',perishable:false,reorderLevel:1,safetyStock:1};
describe('Shared procurement command validation',()=>{
 it('rejects stale membership, inactive outlet and cashier access',()=>{
  expect(()=>authorizeProcurement({...buyer,active:true},buyer,{active:true})).not.toThrow();
  expect(()=>authorizeProcurement({...buyer,active:false},buyer,{active:true})).toThrow();
  expect(()=>authorizeProcurement({...buyer,branchId:'other',active:true},buyer,{active:true})).toThrow();
  expect(()=>authorizeProcurement({...buyer,role:'CASHIER',active:true},{...buyer,role:'CASHIER'},{active:true})).toThrow();
 });
 it('persists immutable lifecycle transitions, independent approval and canonical ingredients',()=>{
  let s=applyProcurementCommand({suppliers:[],orders:[],revision:0},{kind:'SAVE_SUPPLIER',input},buyer,[],'s',now).state;
  expect(()=>applyProcurementCommand(s,{kind:'SAVE_SUPPLIER',input},buyer,[],'s2',now)).toThrow();
  const cmd={kind:'CREATE_PO',supplierId:'s',items:[{ingredientId:'i',qty:10,unitCostPaise:5}]};
  expect(()=>applyProcurementCommand(s,cmd,buyer,[],'p',now)).toThrow();
  s=applyProcurementCommand(s,cmd,buyer,[ing],'p',now).state;
  s=applyProcurementCommand(s,{kind:'TRANSITION_PO',id:'p',next:'SUBMITTED'},buyer,[],'x',now).state;
  expect(()=>applyProcurementCommand(s,{kind:'TRANSITION_PO',id:'p',next:'APPROVED'},buyer,[],'x',now)).toThrow();
  s=applyProcurementCommand(s,{kind:'TRANSITION_PO',id:'p',next:'APPROVED'},manager,[],'x',now).state;
  expect(s.orders[0].approvedByUid).toBe('manager');
  expect(()=>applyProcurementCommand(s,{kind:'DEACTIVATE_SUPPLIER',id:'s'},buyer,[],'x',now)).toThrow();
  expect(()=>applyProcurementCommand(s,{kind:'TRANSITION_PO',id:'p',next:'RECEIVED'},manager,[],'x',now)).toThrow();
 });
});
describe.skipIf(!process.env.FIRESTORE_EMULATOR_HOST)('Procurement emulator transaction',()=>{
 it('deduplicates commands across repository instances and rechecks staff membership',async()=>{
  const db=createFirestoreOutboxClient('demo-paanagam-pos','(default)'),suffix=crypto.randomUUID(),actor={uid:'buyer-'+suffix,role:'PURCHASE_MANAGER' as const,branchId:'b-'+suffix};
  await db.collection('users').doc(actor.uid).set({...actor,active:true});
  await db.collection('branches').doc(actor.branchId).set({active:true});
  try{
   const a=new PosProcurementRepository(db),b=new PosProcurementRepository(db),key=crypto.randomUUID(),cmd={kind:'SAVE_SUPPLIER',input};
   const result=await Promise.all([a.execute(actor,key,cmd),b.execute(actor,key,cmd)]);
   expect(result.filter(r=>r.deduplicated).length).toBe(1);
   expect((await a.read(actor)).suppliers.length).toBe(1);
   await expect(b.execute(actor,key,{...cmd,input:{...input,name:'Different'}})).rejects.toThrow();
   await db.collection('users').doc(actor.uid).update({active:false});
   await expect(a.execute(actor,crypto.randomUUID(),cmd)).rejects.toThrow();
  }finally{await db.recursiveDelete(db.collection('posProcurement').doc(actor.branchId));await db.collection('users').doc(actor.uid).delete();await db.collection('branches').doc(actor.branchId).delete();}
 },30000);
});
