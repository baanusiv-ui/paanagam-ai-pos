import {createPublicKey,verify} from 'node:crypto';
import {resolveDormantGstPolicy} from '../engines/checkoutGstPolicy';
import type {Ingredient} from '../types/domain';
import {approvedDigest} from './openingBook';
import {finishedInventoryDigest,reconcileInventoryBaseline} from './posInventoryBaseline';

const outlet='branch_valayapatty';
type Evidence={reviewReference:string;validThrough:string;cutoff:string};
type Approvals={ownerSignature:string;reviewerSignature:string};
type Trust={ownerId:string;reviewerId:string;ownerKey:string;reviewerKey:string};
function trust():Trust{
 const keys=JSON.parse(process.env.POS_OPENING_TRUST_JSON||'null');
 if(!keys||![keys.ownerId,keys.reviewerId].every(id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id))||
    keys.ownerId===keys.reviewerId)throw Error('Independent opening trust is missing');
 return keys;
}
function proof(payload:string,signatures:Approvals,keys:Trust){
 const owner=createPublicKey(keys.ownerKey),reviewer=createPublicKey(keys.reviewerKey);
 if(owner.asymmetricKeyType!=='ed25519'||reviewer.asymmetricKeyType!=='ed25519'||owner.equals(reviewer))throw Error('Separate Ed25519 keys required');
 for(const [key,sig] of [[owner,signatures.ownerSignature],[reviewer,signatures.reviewerSignature]] as const){
  if(typeof sig!=='string'||!/^[A-Za-z0-9+/]{86}==$/.test(sig)||!verify(null,Buffer.from(payload),key,Buffer.from(sig,'base64')))throw Error('Invalid opening approval');
 }
}
function message(e:Evidence,digest:string,keys:Trust,day:string){
 if(typeof e.cutoff!=='string'||!Number.isFinite(Date.parse(e.cutoff))||new Date(e.cutoff).toISOString()!==e.cutoff)throw Error('Invalid cutoff');
 const gst=resolveDormantGstPolicy({mode:'DORMANT',registration:'UNREGISTERED',reviewReference:e.reviewReference,validThrough:e.validThrough,revision:'zero-'+digest.slice(0,48)},day)!;
 return JSON.stringify({purpose:'pos-zero-opening-v1',organization:'paanagam',outlet,owner:keys.ownerId,reviewer:keys.reviewerId,
  cutoff:e.cutoff,legacyWritesFrozen:true,source:approvedDigest,digest,inventoryPaise:0,financialBalancePaise:0,gst});
}
export function zeroOpening(owner:string,ingredients:Ingredient[],evidence:Evidence,day:string,signatures?:Approvals){
 const keys=trust();
 if(owner!==keys.ownerId)throw Error('Unexpected opening owner');
 const inventory=reconcileInventoryBaseline(outlet,ingredients,[]);
 const payload=message(evidence,inventory.digest,keys,day);
 if(!signatures)return {payload};
 if(Date.parse(evidence.cutoff)>Date.now())throw Error('Future cutoff');
 proof(payload,signatures,keys);
 return {payload,manifest:{branchId:outlet,state:'RECONCILED_READ_ONLY',sourceRevision:approvedDigest,legacyWritesFrozen:true,
  preparedBy:owner,verifiedBy:keys.reviewerId,...inventory,finishedDigest:finishedInventoryDigest([]),
  opening:{payload,ownerSignature:signatures.ownerSignature,reviewerSignature:signatures.reviewerSignature}}};
}
// Existing GST documents always take precedence, including expired or invalid evidence.
export function registerGst(stored:unknown,manifest:any,day:string){
 if(stored!==undefined||!manifest?.opening)return resolveDormantGstPolicy(stored,day);
 const keys=trust(),signed=manifest.opening;
 proof(signed.payload,signed,keys);
 const original=JSON.parse(signed.payload);
 if(original.owner!==manifest.preparedBy||original.reviewer!==manifest.verifiedBy||manifest.branchId!==outlet||
    !/^[a-f0-9]{64}$/.test(original.digest)||signed.payload!==message({...original.gst,cutoff:original.cutoff},original.digest,keys,day))throw Error('Opening evidence mismatch');
 return resolveDormantGstPolicy(original.gst,day);
}
