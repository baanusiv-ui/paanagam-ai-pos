import test from 'node:test';
import assert from 'node:assert/strict';
import {createGoogleOwnerStore} from './google-owner-store.mjs';
test('cashier drafts only, never staff activation or caller-supplied scope',async()=>{
 const id='12345678-1234-4234-9234-123456789012';
 const calls=[];
 const store=createGoogleOwnerStore({key:'aa'.repeat(32),verifyClaims:()=>{},now:()=>100,query:async(sql,args)=>{
  calls.push(args);return {rows:[{value:{saved:true}}]};
 }});
 const add={op:'add',name:' Test ',email:' TEST@example.org ',role:'CASHIER'};
 for(const input of [{...add,role:'OWNER'},{op:'activate'},{op:'invite'},{op:'revoke'}])
  await assert.rejects(store.cashierDraft(id,id,input));
 await assert.rejects(store.cashierDraft(id,'',add));
 assert.equal(calls.length,0);
 await store.cashierDraft(id,id,{...add,outletId:'other',state:'activated'});
 await store.cashierDraft(id,id,{op:'list'});
 assert.deepEqual(JSON.parse(calls[0][4]),{...add,name:'Test',email:'test@example.org'});
 assert.equal(calls[0][2],120);
 assert.notDeepEqual(calls[0][5],calls[1][5]);
});