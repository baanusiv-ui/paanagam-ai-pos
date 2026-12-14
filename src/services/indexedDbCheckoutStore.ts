import {validateOfflineCommand,commandScopeMatches,assertOfflineAck} from './sharedOfflineCheckout';
import type {OfflineCheckoutCommand,OfflineScope,OfflineAck,OfflineCheckoutStore} from './sharedOfflineCheckout';
type EncryptedRecord={id:string;scope:OfflineScope;iv:Uint8Array;cipher:ArrayBuffer;createdAt:string;ack?:OfflineAck};
const DB='paanagam-shared-checkout-v1',KEY='device-key';
const req=<T>(r:IDBRequest<T>)=>new Promise<T>((resolve,reject)=>{r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error??Error('IndexedDB request failed.'));});
const done=(t:IDBTransaction)=>new Promise<void>((resolve,reject)=>{t.oncomplete=()=>resolve();t.onabort=()=>reject(t.error??Error('IndexedDB transaction aborted.'));t.onerror=()=>reject(t.error??Error('IndexedDB transaction failed.'));});
const sameBytes=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
const aad=(id:string,scope:OfflineScope)=>new TextEncoder().encode(JSON.stringify([DB,id,scope.uid,scope.branchId,scope.shiftId]));
async function openDb(){
 if(typeof indexedDB==='undefined'||!globalThis.crypto?.subtle)throw Error('Secure device storage unavailable; offline checkout disabled.');
 const r=indexedDB.open(DB,1);
 r.onupgradeneeded=()=>{r.result.createObjectStore('keys');r.result.createObjectStore('commands',{keyPath:'id'});};
 return req(r);
}
async function deviceKey(db:IDBDatabase,allowCreate:boolean){
 const found=await req(db.transaction('keys','readonly').objectStore('keys').get(KEY)) as CryptoKey|undefined;
 if(found){if(found.extractable||found.algorithm.name!=='AES-GCM'||!found.usages.includes('encrypt')||!found.usages.includes('decrypt'))throw Error('Invalid device key.');return found;}
 if(!allowCreate)throw Error('Device key missing; preserve records for reconciliation.');
 if(await req(db.transaction('commands','readonly').objectStore('commands').count())>0){
  // Another tab may have committed the key and its first command since our first read.
  return deviceKey(db,false);
 }
 const candidate=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
 const t=db.transaction('keys','readwrite'),completion=done(t);
 t.objectStore('keys').add(candidate,KEY);
 try{await completion;return candidate;}catch{
  const winner=await req(db.transaction('keys','readonly').objectStore('keys').get(KEY)) as CryptoKey|undefined;
  if(!winner||winner.extractable||winner.algorithm.name!=='AES-GCM'||!winner.usages.includes('encrypt')||!winner.usages.includes('decrypt'))throw Error('Device key could not be saved.');return winner;
 }
}
export async function encryptCheckoutCommand(c:OfflineCheckoutCommand,key:CryptoKey){
 validateOfflineCommand(c);
 if(key.extractable||key.algorithm.name!=='AES-GCM')throw Error('Non-extractable AES-GCM device key required.');
 const iv=crypto.getRandomValues(new Uint8Array(12)),cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(c.input.txId,c.scope)},key,new TextEncoder().encode(JSON.stringify(c)));
 return {id:c.input.txId,scope:c.scope,iv,cipher,createdAt:c.createdAt};
}
export async function decryptCheckoutCommand(r:EncryptedRecord,key:CryptoKey,scope:OfflineScope){
 if(r.scope.uid!==scope.uid||r.scope.branchId!==scope.branchId||r.scope.shiftId!==scope.shiftId)throw Error('Offline command scope mismatch.');
 const plaintext=await crypto.subtle.decrypt({name:'AES-GCM',iv:new Uint8Array(r.iv),additionalData:aad(r.id,r.scope)},key,r.cipher);
 const c=validateOfflineCommand(JSON.parse(new TextDecoder().decode(plaintext)) as OfflineCheckoutCommand);
 if(!commandScopeMatches(c,scope)||c.input.txId!==r.id)throw Error('Offline record integrity mismatch.');return c;
}
// One immutable command per txId, durable before network attempt; no deletion or legacy import.
export class IndexedDbCheckoutStore implements OfflineCheckoutStore{
 async put(c:OfflineCheckoutCommand){
  validateOfflineCommand(c);
  const db=await openDb();
  try{
   const key=await deviceKey(db,true),row=await encryptCheckoutCommand(c,key);
   const t=db.transaction('commands','readwrite'),completion=done(t);t.objectStore('commands').add(row);
   try{await completion;}catch{
    const r=await req(db.transaction('commands','readonly').objectStore('commands').get(row.id)) as EncryptedRecord|undefined;
    if(!r||JSON.stringify(await decryptCheckoutCommand(r,key,c.scope))!==JSON.stringify(c))throw Error('Offline transaction ID conflict or storage failure.');
   }
  }finally{db.close();}
 }
 async get(txId:string,scope:OfflineScope){
  const db=await openDb();try{
   const row=await req(db.transaction('commands','readonly').objectStore('commands').get(txId)) as EncryptedRecord|undefined;
   if(!row)throw Error('Offline checkout record missing.');
   return await decryptCheckoutCommand(row,await deviceKey(db,false),scope);
  }finally{db.close();}
 }
 async acknowledge(c:OfflineCheckoutCommand,ack:OfflineAck){
  assertOfflineAck(c,ack);
  const db=await openDb();try{
   const row=await req(db.transaction('commands','readonly').objectStore('commands').get(c.input.txId)) as EncryptedRecord|undefined;
   if(!row||JSON.stringify(await decryptCheckoutCommand(row,await deviceKey(db,false),c.scope))!==JSON.stringify(c))throw Error('Offline acknowledgement record mismatch.');
   const t=db.transaction('commands','readwrite'),completion=done(t),store=t.objectStore('commands'),read=store.get(row.id);
   read.onsuccess=()=>{const current=read.result as EncryptedRecord|undefined;if(!current||current.createdAt!==row.createdAt||!sameBytes(new Uint8Array(current.cipher),new Uint8Array(row.cipher))||!sameBytes(new Uint8Array(current.iv),new Uint8Array(row.iv))||JSON.stringify(current.scope)!==JSON.stringify(row.scope)||(current.ack&&JSON.stringify(current.ack)!==JSON.stringify(ack))){t.abort();return;}store.put({...current,ack});};
   await completion;
  }finally{db.close();}
 }
 async list(scope:OfflineScope){
  const rows=await this.listForActor(scope,scope.shiftId);
  return rows.map(({txId,createdAt,locallyAcknowledged})=>({txId,createdAt,locallyAcknowledged}));
 }
 async listForActor(actor:Pick<OfflineScope,'uid'|'branchId'>,shiftId?:string){
  const db=await openDb();try{
   const rows=await req(db.transaction('commands','readonly').objectStore('commands').getAll()) as EncryptedRecord[];
   // Acknowledgements are local hints only; always reconcile server before issuing receipts.
   const scoped=rows.filter(r=>r.scope.uid===actor.uid&&r.scope.branchId===actor.branchId&&(shiftId===undefined||r.scope.shiftId===shiftId));
   if(!scoped.length)return [];
   const key=await deviceKey(db,false);
   for(const row of scoped){
    const scope={uid:actor.uid,branchId:actor.branchId,shiftId:row.scope.shiftId};
    const command=await decryptCheckoutCommand(row,key,scope);
    if(row.ack)assertOfflineAck(command,row.ack);
   }
   return scoped.map(r=>({txId:r.id,createdAt:r.createdAt,locallyAcknowledged:!!r.ack,shiftId:r.scope.shiftId}));
  }finally{db.close();}
 }
}
