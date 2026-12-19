import {createPublicKey,verify,createHmac,timingSafeEqual} from 'node:crypto';
import {resolveDormantGstPolicy} from '../engines/checkoutGstPolicy';
import type {Ingredient} from '../types/domain';
import {approvedDigest,isApprovedOpeningDigest} from './openingBook';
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
function message(e:Evidence,digest:string,keys:Pick<Trust,'ownerId'|'reviewerId'>,day:string,source=approvedDigest){
 if(!isApprovedOpeningDigest(source))throw Error('Unapproved opening source');
 if(typeof e.cutoff!=='string'||!Number.isFinite(Date.parse(e.cutoff))||new Date(e.cutoff).toISOString()!==e.cutoff)throw Error('Invalid cutoff');
 const gst=resolveDormantGstPolicy({mode:'DORMANT',registration:'UNREGISTERED',reviewReference:e.reviewReference,validThrough:e.validThrough,revision:'zero-'+digest.slice(0,48)},day)!;
 return JSON.stringify({purpose:'pos-zero-opening-v1',organization:'paanagam',outlet,owner:keys.ownerId,reviewer:keys.reviewerId,
  cutoff:e.cutoff,legacyWritesFrozen:true,source,digest,inventoryPaise:0,financialBalancePaise:0,gst});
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
// Candidate-only solo-owner approval: the authenticated AAL2 owner attests the
// evidence; the server independently recomputes the zero reconciliation. This
// is not a second human approval. Preserve the legacy two-signature path.
const soloVerifier='system:pos-opening-reconciliation';
const soloMode='OWNER_MFA';
type OwnerScope={ok:boolean;role:string;aal:string;userId:string;organizationId:string;outletId:string};
function openingMac(payload:string){
 const secret=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!secret||!/^[a-f0-9]{64}$/i.test(secret))throw Error('Opening proof key unavailable');
 return createHmac('sha256',Buffer.from(secret,'hex')).update('paanagam-pos-opening-proof-v1:').update(payload).digest('hex');
}
function soloMessage(owner:string,e:Evidence,digest:string,day:string,source=approvedDigest){
 const base=JSON.parse(message(e,digest,{ownerId:owner,reviewerId:soloVerifier},day,source));
 return JSON.stringify({...base,purpose:'pos-zero-opening-mfa-v1',approvalMode:soloMode});
}
export function ownerMfaZeroOpening(access:OwnerScope,ingredients:Ingredient[],evidence:Evidence,day:string,approvalPayload?:string,source=approvedDigest){
 if(access.ok!==true||access.role!=='OWNER'||access.aal!=='aal2'||access.organizationId!=='paanagam'||
    access.outletId!==outlet||!/^[A-Za-z0-9_-]{1,128}$/.test(access.userId))throw Error('Verified outlet owner MFA required');
 const inventory=reconcileInventoryBaseline(outlet,ingredients,[]);
 const payload=soloMessage(access.userId,evidence,inventory.digest,day,source);
 if(Date.parse(evidence.cutoff)>Date.now())throw Error('Future cutoff');
 if(approvalPayload===undefined)return {payload};
 if(approvalPayload!==payload)throw Error('Opening approval changed');
 const mac=openingMac(payload);
 return {payload,manifest:{branchId:outlet,state:'RECONCILED_READ_ONLY',sourceRevision:source,legacyWritesFrozen:true,
  preparedBy:access.userId,verifiedBy:soloVerifier,approvalMode:soloMode,...inventory,finishedDigest:finishedInventoryDigest([]),
  opening:{payload,approvalMode:soloMode,mac}}};
}
// Fresh outlet approval is separate from historical migration reconciliation.
// The scope and exclusion evidence are read from trusted server-side records.
// Neither a client-supplied cutoff nor a client-supplied freeze flag is proof.
export type FreshScope={opening_mode:string;opening_state:string;historical_import_required:boolean;owner_approval_reference:string};
export type LegacyExclusion={organizationId:string;outletId:string;state:'VERIFIED_BLOCKED';method:'LEGACY_ACCESS_DISABLED'|'VERIFIED_LEGACY_WRITE_GUARD';reference:string;verifiedAt:string};
const freshMode='OWNER_MFA_FRESH_START';
const freshRef=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9_./:-]{1,200}$/.test(v);
export function assertFreshOpeningEvidence(scope:unknown,exclusion:unknown,storedGst:unknown,day:string){
 const s=scope as FreshScope|undefined;
 const e=exclusion as LegacyExclusion|undefined;
 if(!s||s.opening_mode!=='FRESH_START'||s.opening_state!=='pending'||s.historical_import_required!==false||!freshRef(s.owner_approval_reference))throw Error('Approved fresh-start scope required');
 if(!e||e.organizationId!=='paanagam'||e.outletId!==outlet||e.state!=='VERIFIED_BLOCKED'||
  !['LEGACY_ACCESS_DISABLED','VERIFIED_LEGACY_WRITE_GUARD'].includes(e.method)||!freshRef(e.reference)||
  typeof e.verifiedAt!=='string'||!Number.isFinite(Date.parse(e.verifiedAt))||new Date(e.verifiedAt).toISOString()!==e.verifiedAt||Date.parse(e.verifiedAt)>Date.now())throw Error('Verified legacy-write exclusion required');
 const gst=resolveDormantGstPolicy(storedGst,day);
 if(!gst||gst.validThrough<'2026-12-22')throw Error('Valid unregistered GST evidence required through opening');
 return {scopeReference:s.owner_approval_reference,legacyExclusion:{organizationId:e.organizationId,outletId:e.outletId,state:e.state,method:e.method,reference:e.reference,verifiedAt:e.verifiedAt},
  gst:{mode:gst.mode,registration:gst.registration,reviewReference:gst.reviewReference,validThrough:gst.validThrough,revision:gst.revision}};
}
function freshMessage(owner:string,digest:string,source:string,evidence:ReturnType<typeof assertFreshOpeningEvidence>,start=commercialOpeningAt){
 if(!isApprovedOpeningDigest(source))throw Error('Unapproved opening source');
 return JSON.stringify({purpose:'pos-fresh-opening-mfa-v1',organization:'paanagam',outlet,owner,reviewer:soloVerifier,openingMode:'FRESH_START',approvalMode:freshMode,
  commercialOpeningAt:start,source,digest,inventoryPaise:0,financialBalancePaise:0,legacyWritesFrozen:true,...evidence});
}
export function ownerMfaFreshOpening(access:OwnerScope,ingredients:Ingredient[],scope:unknown,exclusion:unknown,storedGst:unknown,day:string,confirmed:boolean,approvalPayload?:string,source=approvedDigest){
 if(access.ok!==true||access.role!=='OWNER'||access.aal!=='aal2'||access.organizationId!=='paanagam'||access.outletId!==outlet||
  !/^[A-Za-z0-9_-]{1,128}$/.test(access.userId)||confirmed!==true)throw Error('Verified owner fresh-start confirmation required');
 const evidence=assertFreshOpeningEvidence(scope,exclusion,storedGst,day);
 const inventory=reconcileInventoryBaseline(outlet,ingredients,[]);
 const payload=freshMessage(access.userId,inventory.digest,source,evidence);
 if(approvalPayload===undefined)return {payload};
 if(approvalPayload!==payload)throw Error('Opening approval changed');
 const mac=openingMac(payload);
 return {payload,manifest:{branchId:outlet,state:'RECONCILED_READ_ONLY',sourceRevision:source,legacyWritesFrozen:true,
  preparedBy:access.userId,verifiedBy:soloVerifier,approvalMode:freshMode,openingMode:'FRESH_START',...inventory,finishedDigest:finishedInventoryDigest([]),
  opening:{payload,approvalMode:freshMode,mac}}};
}
// Existing GST documents always take precedence, including expired or invalid evidence.
export function registerGst(stored:unknown,manifest:any,day:string){
 const fresh=manifest?.openingMode==='FRESH_START'||manifest?.approvalMode===freshMode||manifest?.opening?.approvalMode===freshMode;
 if(fresh&&manifest?.opening?.approvalMode!==freshMode)throw Error('Missing fresh opening proof');
 if(!fresh&&(stored!==undefined||!manifest?.opening))return resolveDormantGstPolicy(stored,day);
 const signed=manifest.opening;
 if(signed.approvalMode===freshMode){
  if(manifest.approvalMode!==freshMode||manifest.openingMode!=='FRESH_START'||manifest.verifiedBy!==soloVerifier||manifest.branchId!==outlet||
   manifest.legacyWritesFrozen!==true||typeof signed.payload!=='string'||typeof signed.mac!=='string'||!/^[a-f0-9]{64}$/.test(signed.mac)||
   !timingSafeEqual(Buffer.from(signed.mac,'hex'),Buffer.from(openingMac(signed.payload),'hex')))throw Error('Invalid fresh opening proof');
  const original=JSON.parse(signed.payload);
  const evidence=assertFreshOpeningEvidence({opening_mode:'FRESH_START',opening_state:'pending',historical_import_required:false,owner_approval_reference:original.scopeReference},original.legacyExclusion,original.gst,stored===undefined?day:'2026-12-22');
  if(original.owner!==manifest.preparedBy||original.source!==manifest.sourceRevision||!/^[a-f0-9]{64}$/.test(original.digest)||
   !['2026-12-19T23:30:00.000Z',commercialOpeningAt].includes(original.commercialOpeningAt)||
   signed.payload!==freshMessage(original.owner,original.digest,original.source,evidence,original.commercialOpeningAt))throw Error('Fresh opening evidence mismatch');
  return stored===undefined?evidence.gst:resolveDormantGstPolicy(stored,day);
 }
 if(signed.approvalMode===soloMode){
  if(manifest.approvalMode!==soloMode||manifest.verifiedBy!==soloVerifier||manifest.branchId!==outlet||
     typeof signed.payload!=='string'||typeof signed.mac!=='string'||!/^[a-f0-9]{64}$/.test(signed.mac)||
     !timingSafeEqual(Buffer.from(signed.mac,'hex'),Buffer.from(openingMac(signed.payload),'hex')))throw Error('Invalid owner MFA opening proof');
  const original=JSON.parse(signed.payload);
  if(original.owner!==manifest.preparedBy||original.source!==manifest.sourceRevision||!isApprovedOpeningDigest(original.source)||!/^[a-f0-9]{64}$/.test(original.digest)||
     signed.payload!==soloMessage(original.owner,{...original.gst,cutoff:original.cutoff},original.digest,day,original.source))throw Error('Opening evidence mismatch');
  return resolveDormantGstPolicy(original.gst,day);
 }
 const keys=trust();
 proof(signed.payload,signed,keys);
 const original=JSON.parse(signed.payload);
 if(original.owner!==manifest.preparedBy||original.reviewer!==manifest.verifiedBy||manifest.branchId!==outlet||
    !/^[a-f0-9]{64}$/.test(original.digest)||signed.payload!==message({...original.gst,cutoff:original.cutoff},original.digest,keys,day))throw Error('Opening evidence mismatch');
 return resolveDormantGstPolicy(original.gst,day);
}

// Outlet-specific launch schedule. The reconciliation cutoff remains a factual
// past instant; the commercial start is a separate future policy.
// Apply only at the isolated hosted cashier boundary, not synthetic rehearsals.
export const commercialOpeningAt='2026-12-21T23:30:00.000Z';
// The 17 December trial is over. Use the same instant for hosted eligibility and trading.
export const operationalOpeningAt=commercialOpeningAt;
export function assertCommercialOpening(operation:unknown,now=Date.now()){
 if(['open','hold','checkout'].includes(String(operation))&&
    (!Number.isFinite(now)||now<Date.parse(operationalOpeningAt)))throw Error('Commercial opening not reached');
}
