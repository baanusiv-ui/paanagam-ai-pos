import {createHash} from 'node:crypto';
import type {Firestore} from 'firebase-admin/firestore';
import type {SharedNonceClaim} from './intelligenceExportAuth';

// Backend-only collection; client rules default deny. Configure and verify
// retention, effective IAM and multi-instance behavior before enabling it.
// No signatures, credentials, raw nonces or customer information are stored.
const collection='posIntelligenceExportNonces';
export function createFirestoreExportNonceClaim(db: Firestore): SharedNonceClaim {
  return async ({nonce,expiresAtSec,nowSec})=>{
    if(!/^[a-zA-Z0-9_-]{16,128}$/.test(nonce)||!Number.isSafeInteger(nowSec)||!Number.isSafeInteger(expiresAtSec)||expiresAtSec<nowSec||expiresAtSec>nowSec+600)throw Error('Invalid replay claim.');
    const id=createHash('sha256').update('pbos-pos-export-v1:paanagam-cafe:valayapatty-namakkal:'+nonce).digest('hex');
    const ref=db.collection(collection).doc(id);
    return db.runTransaction(async tx=>{
      const snap=await tx.get(ref);
      if(snap.exists){
        const previous=snap.get('expiresAtSec');
        if(!Number.isSafeInteger(previous))throw Error('Invalid stored replay claim.');
        if(previous>=nowSec)return false;
      }
      // Keep a conservative retention margin after the replay window. Firestore
      // TTL is optional cleanup, never the mechanism that enforces uniqueness.
      tx.set(ref,{expiresAtSec,deleteAfter:new Date((expiresAtSec+3600)*1000)});
      return true;
    });
  };
}
