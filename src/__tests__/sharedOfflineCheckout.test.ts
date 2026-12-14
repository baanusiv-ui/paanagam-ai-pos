import {describe,it,expect,vi} from 'vitest';
import {recoverOfflineCheckout,assertCheckoutRequestScope,assertOfflineAck,validAcknowledgedBillNumber} from '../services/sharedOfflineCheckout';
import type {OfflineCheckoutCommand,OfflineAck} from '../services/sharedOfflineCheckout';
import {encryptCheckoutCommand,decryptCheckoutCommand} from '../services/indexedDbCheckoutStore';
const scope={uid:'cashier',branchId:'branch',shiftId:'shift'};
const c:OfflineCheckoutCommand={version:1,scope,createdAt:'2026-12-10T00:00:00Z',input:{txId:'tx1',shiftId:'shift',orderType:'DINE_IN',lines:[{productId:'p',qty:1,modifierIds:[]}],discountPercent:0,payments:[{method:'CASH',amountPaise:1000}],expectedQuoteFingerprint:'quote'}};
const ack:OfflineAck={status:'ACKNOWLEDGED',saleId:'tx1',billNumber:'B1'};
describe('Offline checkout durable acknowledgement contract',()=>{
 it('recovers a committed command without replay and requires confirmation for unknown commands',async()=>{
  const store={put:vi.fn(async()=>{}),get:vi.fn(async()=>c),acknowledge:vi.fn(async()=>{})};
  const transport={reconcile:vi.fn(async()=>({status:'UNACKNOWLEDGED' as const})),replay:vi.fn(async()=>ack)};
  expect(await recoverOfflineCheckout(store,transport,'tx1',scope)).toEqual({status:'REVIEW_REQUIRED'});
  expect(transport.replay).not.toHaveBeenCalled();expect(store.acknowledge).not.toHaveBeenCalled();
  expect(await recoverOfflineCheckout(store,transport,'tx1',scope,true)).toEqual(ack);
  expect(transport.replay).toHaveBeenCalledWith(c);expect(store.acknowledge).toHaveBeenCalledWith(c,ack);
  const existing={reconcile:vi.fn(async()=>ack),replay:vi.fn(async()=>ack)};
  expect(await recoverOfflineCheckout(store,existing,'tx1',scope,true)).toEqual(ack);expect(existing.replay).not.toHaveBeenCalled();
 });
 it('preserves pending records on network loss, mismatched receipt or wrong scope',async()=>{
  const store={put:vi.fn(async()=>{}),get:vi.fn(async()=>c),acknowledge:vi.fn(async()=>{})};
  const failed={reconcile:vi.fn(async()=>{throw Error('Network lost');}),replay:vi.fn(async()=>ack)};
  await expect(recoverOfflineCheckout(store,failed,'tx1',scope,true)).rejects.toThrow();
  await expect(recoverOfflineCheckout(store,{...failed,reconcile:async()=>({...ack,saleId:'other'})},'tx1',scope)).rejects.toThrow();
  await expect(recoverOfflineCheckout(store,failed,'tx1',{...scope,branchId:'other'},true)).rejects.toThrow();
  expect(store.acknowledge).not.toHaveBeenCalled();
 });
 it('encrypts with a nonextractable key and rejects tampering or a different actor',async()=>{
  const k=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  const row=await encryptCheckoutCommand(c,k);
  expect(await decryptCheckoutCommand(row,k,scope)).toEqual(c);
  await expect(decryptCheckoutCommand(row,k,{...scope,uid:'other'})).rejects.toThrow();
  const tampered=new Uint8Array(row.cipher.slice(0));tampered[0]^=1;
  await expect(decryptCheckoutCommand({...row,cipher:tampered.buffer},k,scope)).rejects.toThrow();
  const other=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  await expect(decryptCheckoutCommand(row,other,scope)).rejects.toThrow();
 });
});

describe('Original checkout identity and acknowledgement integrity',()=>{
 it('rejects absent, changed cashier, changed outlet or changed shift before checkout',()=>{
  expect(()=>assertCheckoutRequestScope(scope,{uid:scope.uid,branchId:scope.branchId},scope.shiftId)).not.toThrow();
  for(const original of [undefined,null,[],{...scope,uid:'other'},{...scope,branchId:'other'},{...scope,shiftId:'other'}]){
   expect(()=>assertCheckoutRequestScope(original,{uid:scope.uid,branchId:scope.branchId},scope.shiftId)).toThrow();
  }
 });
 it('rejects missing and coerced malformed bill references',()=>{
  for(const bill of [undefined,null,123,'',' ','undefined','null','NaN',' B1','B1\n','x'.repeat(301)]){
   expect(validAcknowledgedBillNumber(bill)).toBe(false);
   expect(()=>assertOfflineAck(c,{...ack,billNumber:bill} as OfflineAck)).toThrow();
  }
  expect(()=>assertOfflineAck(c,ack)).not.toThrow();
 });
 it('retains original command if reconciliation returns a malformed bill',async()=>{
  const store={put:vi.fn(async()=>{}),get:vi.fn(async()=>c),acknowledge:vi.fn(async()=>{})};
  const transport={reconcile:vi.fn(async()=>({...ack,billNumber:'undefined'})),replay:vi.fn(async()=>ack)};
  await expect(recoverOfflineCheckout(store,transport,'tx1',scope,true)).rejects.toThrow();
  expect(store.acknowledge).not.toHaveBeenCalled();
  expect(transport.replay).not.toHaveBeenCalled();
 });
});
