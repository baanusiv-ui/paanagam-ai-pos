import type {CheckoutInput} from '../engines/sharedCheckoutEngine';
import {validateCheckoutReceiptContact} from '../engines/checkoutReceiptContact';
export type OfflineScope={uid:string;branchId:string;shiftId:string};
export type OfflineCheckoutCommand={version:1;scope:OfflineScope;input:CheckoutInput;createdAt:string};
export type OfflineAck={status:'ACKNOWLEDGED';saleId:string;billNumber:string};
export type RecoveryResult=OfflineAck|{status:'UNACKNOWLEDGED'};
export interface OfflineCheckoutStore{
 put(command:OfflineCheckoutCommand):Promise<void>;
 get(txId:string,scope:OfflineScope):Promise<OfflineCheckoutCommand>;
 acknowledge(command:OfflineCheckoutCommand,ack:OfflineAck):Promise<void>;
}
export interface CheckoutRecoveryTransport{
 reconcile(command:OfflineCheckoutCommand):Promise<RecoveryResult>;
 replay(command:OfflineCheckoutCommand):Promise<OfflineAck>;
}
const id=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export function validateOfflineCommand(c:OfflineCheckoutCommand){
 if(!c||c.version!==1||!c.scope||!id(c.scope.uid)||!id(c.scope.branchId)||c.scope.branchId==='ALL'||!id(c.scope.shiftId)||!c.input||!id(c.input.txId)||c.input.shiftId!==c.scope.shiftId||!c.input.expectedQuoteFingerprint||typeof c.input.expectedQuoteFingerprint!=='string'||c.input.expectedQuoteFingerprint.length>32000||!Array.isArray(c.input.lines)||!c.input.lines.length||c.input.lines.length>50||!Number.isFinite(Date.parse(c.createdAt))||JSON.stringify(c).length>64000)throw Error('Invalid or unscoped offline checkout intent.');
 validateCheckoutReceiptContact(c.input.receiptContact);
 return c;
}
export function commandScopeMatches(c:OfflineCheckoutCommand,s:OfflineScope){return c.scope.uid===s.uid&&c.scope.branchId===s.branchId&&c.scope.shiftId===s.shiftId;}
export function assertCheckoutRequestScope(scope:unknown, actor:{uid:string;branchId:string}, shiftId:unknown): asserts scope is OfflineScope {
 if(!scope||typeof scope!=='object'||Array.isArray(scope))throw Error('Original checkout scope required.');
 const s=scope as Partial<OfflineScope>;
 if(!id(s.uid)||!id(s.branchId)||!id(s.shiftId)||s.branchId==='ALL'||s.uid!==actor.uid||s.branchId!==actor.branchId||s.shiftId!==shiftId)throw Error('Original checkout scope mismatch.');
}
export function validAcknowledgedBillNumber(value:unknown): value is string {
 return typeof value==='string'&&value.length<=300&&value.trim()===value&&value.length>0&&!/^(undefined|null|nan)$/i.test(value)&&!/[\x00-\x1f\x7f]/.test(value);
}
export function assertOfflineAck(c:OfflineCheckoutCommand,a:OfflineAck){
 if(!a||a.status!=='ACKNOWLEDGED'||a.saleId!==c.input.txId||!validAcknowledgedBillNumber(a.billNumber))throw Error('Missing or mismatched server acknowledgement.');
}
export async function recoverOfflineCheckout(store:OfflineCheckoutStore,transport:CheckoutRecoveryTransport,txId:string,scope:OfflineScope,confirmUnacknowledgedReplay=false){
 const c=validateOfflineCommand(await store.get(txId,scope));
 if(!commandScopeMatches(c,scope)||c.input.txId!==txId)throw Error('Offline command scope mismatch.');
 const found=await transport.reconcile(c);
 if(found.status==='UNACKNOWLEDGED'&&!confirmUnacknowledgedReplay)return {status:'REVIEW_REQUIRED' as const};
 if(found.status!=='UNACKNOWLEDGED'&&found.status!=='ACKNOWLEDGED')throw Error('Invalid recovery response.');
 const ack=found.status==='ACKNOWLEDGED'?found:await transport.replay(c);
 assertOfflineAck(c,ack);
 await store.acknowledge(c,ack);
 return ack;
}
