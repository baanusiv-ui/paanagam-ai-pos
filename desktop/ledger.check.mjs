import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {terminal} from './database.mjs';
import {root,digest} from './protocol.mjs';
import {demoActor,sample} from './sample.mjs';
import {checkoutQuoteFingerprint} from '../src/engines/checkoutQuote.ts';
process.env.POS_EXPRESS_CANDIDATE=process.env.PAANAGAM_SUPABASE_CANDIDATE='1';
const now=Date.parse('2026-12-22T00:00:00Z'),a=demoActor(now),shiftId=randomUUID();
const open={op:'open',input:{cash:0,petty:0,requestId:shiftId}};
async function order(t,qty=1,method='CASH'){
 const state=await t.run(a,{op:'state'},now);
 const input={txId:randomUUID(),shiftId,orderType:'DINE_IN',discountPercent:0,lines:[{productId:'p',qty,modifierIds:[]}],
 payments:[{method,amountPaise:1000*qty,...(method==='UPI'?{reference:'bank-verified-123'}:{})}]};
 input.expectedQuoteFingerprint=checkoutQuoteFingerprint(input,state.products,state.revision);
 return {op:'checkout',input};
}
const path=()=>join(mkdtempSync(join(tmpdir(),'pos-')),'test.sqlite');
function lot(t){return JSON.parse(t.db.prepare("select body from documents where path=? and id='lot'").get(root+'/lots').body).remainingQty}
test('gate, bounded authorization, offline cash, rollback, restart and manual replay',async()=>{
 const f=path();let t=terminal(f);await sample(t);
 const early=now-3600000;
 await assert.rejects(t.run(demoActor(early),open,early),/opening/);
 await assert.rejects(t.run(a,open,a.until),/expired/);
 await assert.rejects(t.run({...a,aal:'aal1'},open,now));
 await t.run(a,open,now);await t.run(a,open,now);
 const sale=await order(t);sale.input.receiptContact={phone:'+919876543210',consent:true};
 await assert.rejects(t.run(a,await order(t,11),now),/stock/);
 assert.equal(lot(t),100);
 t.db.exec("create trigger crash before insert on outbox begin select raise(abort,'power loss');end");
 await assert.rejects(t.run(a,sale,now),/power loss/);
 assert.equal(lot(t),100);t.db.exec('drop trigger crash');
 const result=await t.run(a,sale,now);
 assert.equal(result.sale.taxPaise,0);assert.ok(result.receiptQueued);
 t.close();t=terminal(f);
 assert.equal(lot(t),90);assert.ok((await t.run(a,sale,now)).deduplicated);
 assert.equal(t.db.prepare('select count(*) n from outbox').get().n,2);
 assert.equal(t.db.prepare('select count(*) n from payments').get().n,1);
 assert.equal(await t.sync(()=>{throw Error()},now),'offline');
 assert.equal(await t.sync(()=>assert.fail(),now+1),'queued');
 const accept=async({event})=>({id:event.eventId,proof:digest(event)});
 assert.equal(await t.sync(accept,now+5000),'acknowledged');
 await t.sync(async()=>({conflict:true}),now+6000);
 await assert.rejects(t.run(a,open,now),/conflict/);
 const backup=path();await t.backup(backup);t.close();
 const restored=terminal(backup);
 assert.equal(lot(restored),90);assert.equal(restored.head().status,'conflict');restored.close();
});
test('discarded refund does not restock, verified UPI only, held bills and blind close',async()=>{
 const t=terminal(path());await sample(t);await t.run(a,open,now);
 const held=await t.run(a,{op:'hold',shiftId,input:{orderType:'DINE_IN',lines:[{productId:'p',qty:1}]}},now);
 await t.run(a,{op:'retrieve',shiftId,input:held},now);
 const bill=await order(t,1,'UPI');
 await assert.rejects(t.run(a,bill,now),/verified/);
 const {sale}=await t.run(a,bill,now,async()=>true);
 await t.run(a,{op:'recordRefund',input:{saleId:sale.id,previous:0,refund:{lines:[{index:0,qty:1}],reason:'Synthetic refund',disposition:'DISCARDED_NO_RESTOCK',settlements:[{method:'UPI',amountPaise:1000,reference:'verified-refund'}]}}},now);
 assert.equal(lot(t),90);
 await t.run(a,{op:'close',shiftId,input:{billCount:1,refundCount:1,countedPettyCashPaise:0,denominations:{500:0,200:0,100:0,50:0,20:0,10:0,coinsPaise:0}}},now);
 await assert.rejects(t.run(a,open,now),/expired/);t.close();
});
test('abrupt subprocess exit retains committed WAL only',()=>{
 const f=path();terminal(f).close();
 const child=spawnSync(process.execPath,['--input-type=module','-e',`import {DatabaseSync} from 'node:sqlite';const d=new DatabaseSync(process.argv[1]);d.exec("insert into meta values('ok','1');begin immediate;delete from meta;");process.exit(42)`,f]);
 assert.equal(child.status,42);const t=terminal(f);assert.equal(t.get('ok'),'1');t.close();
});


import {offline} from './security.mjs';
import {printReceipt} from './print.mjs';
test('printer failure is logged without replaying sale, explicit copy works',async()=>{
 const t=terminal(path());await sample(t);await t.run(a,open,now);
 const bill=await t.run(a,await order(t),now);
 await assert.rejects(printReceipt(t,'Thermal',bill.sale.billNumber,80,async()=>{throw Error('offline')}));
 await printReceipt(t,'Thermal','COPY '+bill.sale.billNumber,80,async()=>{});
 assert.equal(t.db.prepare('select count(*) n from payments').get().n,1);
 assert.deepEqual(t.db.prepare('select outcome from print_log order by id').all().map(r=>r.outcome),['check paper','spooled']);t.close();
});
test('bounded offline authorization and attempt limit with fake vault',()=>{
 const t=terminal(path()),grant=offline(t,{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:b=>b.toString()});
 grant.issue(a,'12345678','synthetic');
 assert.equal(grant.unlock('12345678',now).grant.userId,a.userId);
 assert.throws(()=>grant.unlock('12345678',a.until));
 for(let i=0;i<5;i++)assert.throws(()=>grant.unlock('99999999',now));
 assert.throws(()=>grant.unlock('12345678',now));t.close();
});
test('owner expense and investment retain distinct UUIDs and exact paise',async()=>{
 const t=terminal(path());await sample(t);
 for(const entryType of ['OWNER_CAPITAL','DAILY']){
  const command={op:'finance',input:{entryType,amountPaise:1000,category:'ELECTRICITY',paymentMethod:'CASH',occurredOn:'2026-12-20',payee:'Fixture',description:'Training',idempotencyKey:randomUUID()}};
  await t.run(a,command,now);
  assert.ok((await t.run(a,command,now)).duplicate);
  await assert.rejects(t.run({...a,role:'CASHIER'},command,now));
 }
 assert.equal(t.db.prepare('select count(*) n from finance').get().n,2);t.close();
});
test('mode identity survives backups and rejects mixed profiles',async()=>{
 const f=path(),t=terminal(f,'training');
 await sample(t);
 const b=path();await t.backup(b);t.close();
 assert.throws(()=>terminal(b,'commercial'),/mismatch/);
 assert.throws(()=>terminal(f,'acceptance'),/mismatch/);
 terminal(b,'training').close();
});
test('in-flight cloud pull never stalls or overwrites local register writes',{timeout:8000},async()=>{
 const t=terminal(path());await sample(t);
 let resume,started;
 const ready=new Promise(resolve=>{started=resolve});
 const waiting=t.sync(()=>new Promise(resolve=>{resume=resolve;started()}));
 await ready;
 await t.run(a,open,now);
 const bill=await order(t);await t.run(a,bill,now);
 resume({rows:[{path:root+'/lots',id:'lot',body:{remainingQty:500}}],cursor:'5'});
 assert.equal(await waiting,'deferred');assert.equal(lot(t),90);
 assert.equal(t.get('cursor'),undefined);t.close();
});
test('partial catalogue is not exposed and keypad codes survive price and display changes',async()=>{
 const t=terminal(path());await sample(t);
 let page=0;
 assert.equal(await t.sync(async()=>{
  if(page++)throw Error('Connection lost');
  return {rows:[{path:'products',id:'p',body:{pricePaise:4000}}],cursor:'3',more:true};
 }),'offline');
 const state=await t.run(a,{op:'state'},now);
 assert.equal(state.products[0].pricePaise,1000);
 assert.equal(state.products[0].terminalCode,'01');
 const p=JSON.parse(t.db.prepare("select body from documents where path='products'").get().body);
 assert.equal(await t.sync(async()=>({rows:[{path:'products',id:'p',body:{...p,sku:'new',pricePaise:2000}}],cursor:'4'})),'pulled');
 const next=await t.run(a,{op:'state'},now);
 assert.equal(next.products[0].pricePaise,2000);
 assert.equal(next.products[0].terminalCode,'01');t.close();
});

test('split cash and UPI rejects pending status and records both tenders exactly once',async()=>{
 const t=terminal(':memory:');
 try{
  await sample(t);await t.run(a,open,now);
  const bill=await order(t);
  bill.input.payments=[{method:'CASH',amountPaise:400},{method:'UPI',amountPaise:600,reference:'123456789012'}];
  const state=await t.run(a,{op:'state'},now);
  bill.input.expectedQuoteFingerprint=checkoutQuoteFingerprint(bill.input,state.products,state.revision);
  await assert.rejects(t.run(a,bill,now,async()=>false),/verified/);
  assert.equal(t.db.prepare('select count(*) n from payments').get().n,0);
  const result=await t.run(a,bill,now,async input=>input.payments[1].amountPaise===600);
  assert.equal(result.sale.taxPaise,0);
  assert.equal(result.sale.totalPaise,1000);
  assert.deepEqual(t.db.prepare('select method,paise from payments order by method').all().map(r=>[r.method,r.paise]),[['CASH',400],['UPI',600]]);
 }finally{t.close()}
});

test('training offset cannot seed or advance linked databases',async()=>{
 for(const mode of ['commercial','acceptance','training']){
  const t=terminal(':memory:',mode);
  try{
   if(mode==='training'){
    await sample(t);
    assert.ok(Date.now()+Number(t.get('trainingOffset')||0)>=now);
   }else{
    await assert.rejects(sample(t),/Training profile/);
    assert.ok(!t.get('sample')&&!t.get('trainingOffset'));
    assert.equal(t.db.prepare('select count(*) n from documents').get().n,0);
   }
  }finally{t.close()}
 }
});
