import {getApiAuthHeaders} from '../lib/apiClient';
import type {Product} from '../types/domain';
import type {CheckoutRecoveryTransport,OfflineCheckoutCommand,OfflineAck,OfflineScope,RecoveryResult} from './sharedOfflineCheckout';
import {assertOfflineAck,validateOfflineCommand} from './sharedOfflineCheckout';
export async function request(branchId:string,action:string,input?:unknown,scope?:OfflineScope){
 const r=await fetch('/api/pos/rehearsal',{method:'POST',cache:'no-store',headers:getApiAuthHeaders({'Content-Type':'application/json'}),body:JSON.stringify({branchId,action,...(input?{input}:{}),...(scope?{scope}:{})})});
 const d=await r.json().catch(()=>null);
 if(!r.ok||!d)throw Error(d?.error||'No server acknowledgement received.');
 return d;
}
export type RehearsalCheckoutContext={scope:OfflineScope;products:Product[];gstRevision?:string};
export async function loadRehearsalContext(branchId:string):Promise<RehearsalCheckoutContext>{
 const d=await request(branchId,'CONTEXT');
 if(d.ok!==true||d.scope?.branchId!==branchId||!Array.isArray(d.products)||!d.scope.uid||!d.scope.shiftId)throw Error('Invalid server checkout context.');
 if(d.gstRevision!==undefined&&(typeof d.gstRevision!=='string'||!/^[a-z0-9-]{1,64}$/.test(d.gstRevision)))throw Error('Invalid checkout GST revision.');
 return {scope:d.scope,products:d.products,gstRevision:d.gstRevision};
}
export const rehearsalTransport:CheckoutRecoveryTransport={
 async reconcile(c):Promise<RecoveryResult>{
  const r=await request(c.scope.branchId,'RECONCILE',validateOfflineCommand(c).input,c.scope);
  if(r.status==='UNACKNOWLEDGED')return r;
  assertOfflineAck(c,r);return r;
 },
 async replay(c):Promise<OfflineAck>{
  const r=await request(c.scope.branchId,'REPLAY',validateOfflineCommand(c).input,c.scope);assertOfflineAck(c,r);return r;
 }
};
export async function sendRehearsalCheckout(c:OfflineCheckoutCommand):Promise<OfflineAck>{
 const r=await request(c.scope.branchId,'CHECKOUT',validateOfflineCommand(c).input,c.scope);assertOfflineAck(c,r);return r;
}
