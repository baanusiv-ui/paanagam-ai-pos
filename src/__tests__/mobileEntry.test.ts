import {it,expect} from 'vitest';
import {planImport} from '../services/inventoryImport';
import {parseEntryInput,directionOf} from '../services/ownerFinanceModel';
import {permitted} from '../../supabase-runtime/mobile-entry.mjs';
const date='2026-12-17';
const entry={idempotencyKey:'a1111111-1111-4111-8111-111111111111',payee:'Fixture',supplierPhone:'',supplierGstin:'',amountPaise:12345,paymentMethod:'UPI',occurredOn:date,invoiceRef:'INV-01',description:'Test',confirmDuplicate:false};
for(const entryType of ['DAILY','OWNER_CAPITAL','ADDITIONAL_CAPITAL']){
 it('accepts Android '+entryType,()=>{
  const input={...entry,entryType,category:entryType==='DAILY'?'RENT':entryType};
  expect(permitted('/api/candidate/owner-admin',{op:'finance',input:{op:'create',input}})).toBe(true);
  const row=parseEntryInput(input,date);
  expect(row.amountPaise).toBe(12345);
  expect(directionOf(row.entryType)).toBe(entryType==='DAILY'?'OUT':'IN');
 });
}
it('creates an invoice and balanced journal from Android lines',()=>{
 const draft={ingredients:[],purchases:[['INV-01',date,'Fixture','','milk','Milk','2.5','l','60','150.00','CASH',''],['INV-01',date,'Fixture','','tea','Tea','1','kg','200','200.00','CASH','']]};
 expect(permitted('/api/candidate/cashier',{op:'inventoryImport',input:{draft}})).toBe(true);
 const {receipts}=planImport(draft,[{id:'milk',name:'Milk',unit:'ml',active:true},{id:'tea',name:'Tea',unit:'g',active:true}],[],[],'branch_valayapatty','fixture',date+'T10:00:00Z');
 expect(receipts).toHaveLength(1);expect(receipts[0].totalPaise).toBe(35000);
 expect(receipts[0].journal.lines.reduce((a:number,b:any)=>a+b.debitPaise-b.creditPaise,0)).toBe(0);
});
it('rejects unrelated operations',()=>{
 expect(permitted('/api/candidate/cashier',{op:'checkout'})).toBe(false);
 expect(permitted('/api/candidate/owner-admin',{op:'finance',input:{op:'reverse'}})).toBe(false);
 expect(permitted('/api/candidate/cashier',{op:'inventoryImport',input:{draft:{ingredients:[['x']],purchases:[]}}})).toBe(false);
});
