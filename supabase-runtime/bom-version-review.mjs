import {createHash,randomBytes} from 'node:crypto';
import {googleSession} from './google-owner-authorization.mjs';
import {productProof} from './product-create.mjs';
const id=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
const reviewId=v=>typeof v==='string'&&(v===''||/^[a-f0-9]{64}$/.test(v));
export function validBomVersionReview(input){
 if(!input||typeof input!=='object'||Array.isArray(input)||!id(input.productId)||!Number.isSafeInteger(input.version)||input.version<1||input.version>1000000)return false;
 if(input.decision==='READ')return Object.keys(input).length===3;
 return ['APPROVE','REVOKE'].includes(input.decision)&&Object.keys(input).length===5&&reviewId(input.expectedReview)&&typeof input.requestNonce==='string'&&/^[a-f0-9]{32}$/.test(input.requestNonce);
}
export async function bomVersionReview(runtime,owner,input){
 const sid=googleSession(owner),key=process.env.POS_OWNER_BROKER_KEY_HEX;
 if(!sid||owner.role!=='OWNER'||owner.organizationId!=='paanagam'||owner.outletId!=='branch_valayapatty'||!validBomVersionReview(input))throw Error('Owner review required');
 if(process.env.POS_MASTER_BOM_VERSION_REVIEW_APPROVED!=='1'||!/^[a-f0-9]{64}$/.test(key??''))return {status:'not_configured'};
 const {productId,version,decision}=input;
 const expectedReview=input.expectedReview??'';
 const requestId=createHash('sha256').update(JSON.stringify([owner.userId,productId,version,decision,expectedReview,input.requestNonce??randomBytes(16).toString('hex')])).digest('hex');
 const payload=JSON.stringify({productId,version,requestId,decision,expectedReview});
 const deadline=Math.floor(Date.now()/1000)+20;
 const proof=productProof(key,'google-bom-version-review-v1',owner.userId,sid,deadline,payload);
 const r=await runtime.query("select pos_google.review_bom_version_v1($1,$2,$3,$4,decode($5,'hex')) as result",[owner.userId,sid,deadline,payload,proof]);
 const result=r.rows[0]?.result;
 if(decision==='READ'){
  if(result?.status!=='review'||result.draft?.productId!==productId||result.draft?.version!==version||!reviewId(result.reviewId)||!['PENDING','APPROVE','REVOKE'].includes(result.decision))throw Error('Invalid review result');
 }else if(!['recorded','already_recorded'].includes(result?.status)||result.requestId!==requestId)throw Error('Review outcome unconfirmed');
 return result;
}
