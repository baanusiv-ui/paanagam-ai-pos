import {createHmac,timingSafeEqual,createHash} from 'node:crypto';
import type {Ingredient,PurchaseBatch,Recipe,Product,StockMovement} from '../types/domain';
import type {CheckoutActor} from '../engines/sharedCheckoutEngine';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {planSharedProduction} from '../engines/sharedProductionEngine';
import {decoctionExpiry,getReferenceDateDay,isCoffeeDecoction} from '../engines/fifoEngine';
import {normalizeUnit} from '../engines/unitConversionEngine';
import {assertFinishedInventoryDigest,assertInventoryBaseline,reconcileInventoryBaseline} from './posInventoryBaseline';
import type {InventoryBaselineManifest} from './posInventoryBaseline';
import type {parseWaBatchDraft} from './waBatchDrafts';

export type BatchDraft=NonNullable<ReturnType<typeof parseWaBatchDraft>>;
type Snapshot={ingredients:Ingredient[];lots:PurchaseBatch[];recipes:Recipe[];products:Product[];finished:ValuedFinishedLot[];movements:StockMovement[];manifest:InventoryBaselineManifest|undefined};
const exact=(s:string)=>s.normalize('NFC').trim().toLowerCase();
export function buildWaBatchPlan(draft:BatchDraft,actor:CheckoutActor,s:Snapshot,checkedAt:string){
 const checked=Date.parse(checkedAt),prepared=Date.parse(draft.preparedAt),received=Date.parse(draft.receivedAt);
 if(actor.role!=='OWNER'||actor.branchId!=='branch_valayapatty'||!/^wa-batch-[a-f0-9]{32}$/.test(draft.key))throw Error('Owner batch scope required');
 // No backdated automatic postings: the first slice is a recent same-business-day review.
 if(![checked,prepared,received].every(Number.isFinite)||prepared>received||received>checked||checked-prepared>15*60000||getReferenceDateDay(checkedAt)!==getReferenceDateDay(draft.preparedAt))throw Error('Historical batch needs manual stock chronology review');
 if(!/^[a-f0-9]{64}$/.test(draft.sourceEvidenceHash)||draft.status!=='PENDING_OWNER_REVIEW'||draft.unit!=='ml'||Date.parse(draft.expiresAt)<=checked||decoctionExpiry(draft.preparedAt)!==draft.expiresAt)throw Error('Exact measured ml and 48-hour expiry required');
 if(s.ingredients.length>500||s.lots.length>1000||s.recipes.length>500||s.products.length>500||s.finished.length>500||s.movements.length>1000)throw Error('Batch snapshot exceeds safe review limits');
 assertInventoryBaseline(s.manifest,actor.branchId,s.ingredients,s.lots);
 assertFinishedInventoryDigest(s.manifest,s.finished);
 const matches=s.recipes.filter(r=>r.approved&&r.targetType==='SEMI_FINISHED'&&r.name&&exact(r.name)===exact(draft.recipeLabel));
 if(matches.length!==1)throw Error('Exactly one approved semi-finished recipe required');
 const recipe=matches[0],output=s.ingredients.find(i=>i.id===recipe.semiFinishedIngredientId);
 // Missing revision chronology is deliberately NOT inferred from a current approval flag.
 if(recipe.ingredients.some(l=>l.substitutes?.length))throw Error('Substituted raw material requires manual production review');
 if(!recipe.updatedAt||!Number.isFinite(Date.parse(recipe.updatedAt))||Date.parse(recipe.updatedAt)>prepared)throw Error('Recipe revision at preparation is unverified');
 if(!output||!isCoffeeDecoction(output.name)||normalizeUnit(output.storageUnit||output.unit)!==draft.unit)throw Error('Only verified timed decoction is supported in this pilot');
 // No posting after intervening stock activity for any input/output, including movements on lots no longer present.
 const affected=new Set([output.id,...recipe.ingredients.map(l=>l.ingredientId),...recipe.ingredients.flatMap(l=>l.substitutes?.map(x=>x.ingredientId)??[])]);
 if(s.movements.some(m=>affected.has(m.ingredientId)&&(!Number.isFinite(Date.parse(m.createdAt))||Date.parse(m.createdAt)>=prepared)))throw Error('Intervening stock activity requires manual review');
 if(s.lots.some(l=>affected.has(l.ingredientId)&&Date.parse(l.receivedAt)>prepared))throw Error('A newer input/output lot requires manual review');
 const input={recipeId:recipe.id,expectedRecipeVersion:recipe.version,plannedQty:draft.plannedQty,actualQty:draft.actualQty,expiryDate:getReferenceDateDay(draft.expiresAt),notes:'Staff WhatsApp batch; reviewed by owner'};
 const plan=planSharedProduction({id:draft.key,input,actor,ingredients:s.ingredients,batches:s.lots,products:s.products,recipes:s.recipes,day:getReferenceDateDay(draft.preparedAt),now:draft.preparedAt});
 const after=reconcileInventoryBaseline(actor.branchId,s.ingredients,plan.batches);
 const outputLot=plan.batches.find(l=>l.id==='output-'+draft.key);
 if(!outputLot||plan.finished||outputLot.expiresAt!==draft.expiresAt||plan.journal.totalDebitPaise!==plan.journal.totalCreditPaise||after.valuePaise!==s.manifest!.valuePaise-plan.record.rawMaterialCostPaise+outputLot.remainingInvoiceValuePaise!)throw Error('Production costs and expiry must reconcile exactly');
 const consumed=plan.movements.filter(m=>m.movementType==='PRODUCTION_CONSUME').map(m=>({lotId:m.batchId,ingredientId:m.ingredientId,quantity:-m.qtyDeltaBase,costPaise:m.totalCostPaise}));
 // Snapshot hash binds source, recipe contents (not just version), FIFO, journal and all balances to one future confirmation.
 const snapshotHash=createHash('sha256').update(JSON.stringify({draft,actor,recipe,output,manifest:s.manifest,ingredients:s.ingredients,lots:s.lots,finished:s.finished,products:s.products,recipes:s.recipes,movements:s.movements,plan,after})).digest('hex');
 const review={status:'review_only' as const,postingEnabled:false,key:draft.key,recipeId:recipe.id,recipeVersion:recipe.version,recipeName:recipe.name,preparedAt:draft.preparedAt,expiresAt:draft.expiresAt,plannedQty:draft.plannedQty,actualQty:draft.actualQty,unit:draft.unit,consumed,rawCostPaise:plan.record.rawMaterialCostPaise,wasteCostPaise:plan.record.wastageCostPaise,outputValuePaise:outputLot.remainingInvoiceValuePaise!,journalDebitPaise:plan.journal.totalDebitPaise,journalCreditPaise:plan.journal.totalCreditPaise,snapshotHash};
 const changes=plan.batches.filter(l=>l.id!==outputLot.id&&s.lots.some(before=>before.id===l.id&&(before.remainingQty!==l.remainingQty||before.remainingInvoiceValuePaise!==l.remainingInvoiceValuePaise)));
 return {review,command:{draft,snapshot:s,afterManifest:{...s.manifest,...after},changes,outputLot,movements:plan.movements,record:plan.record,journal:plan.journal,snapshotHash}};
}
export function reviewWaBatch(draft:BatchDraft,actor:CheckoutActor,s:Snapshot,checkedAt:string){return buildWaBatchPlan(draft,actor,s,checkedAt).review;}
type Review=ReturnType<typeof reviewWaBatch>;
const proof=(secret:string,uid:string,sid:string,deadline:number,review:Review)=>createHmac('sha256',Buffer.from(secret,'hex')).update(JSON.stringify(['wa-batch-review-v1','paanagam','branch_valayapatty',uid,sid,deadline,review])).digest('hex');
// Only trusted backend code may sign; token does not authorize SQL and cannot be redeemed while posting is held.
export function signWaBatchReview(secret:string,uid:string,sid:string,review:Review,nowSeconds:number){
 if(!/^[a-f0-9]{64}$/.test(secret)||!uid||!sid||!Number.isSafeInteger(nowSeconds)||review.status!=='review_only')throw Error('Invalid review authorization');
 const deadline=nowSeconds+180;
 return deadline+':'+proof(secret,uid,sid,deadline,review);
}
export function verifyWaBatchReview(secret:string,uid:string,sid:string,review:Review,token:string,nowSeconds:number){
 if(!/^[a-f0-9]{64}$/.test(secret)||!uid||!sid||!Number.isSafeInteger(nowSeconds)||!/^\d{10}:[a-f0-9]{64}$/.test(token))return false;
 const [stamp,sig]=token.split(':'),deadline=Number(stamp);
 return deadline>nowSeconds&&deadline<=nowSeconds+180&&timingSafeEqual(Buffer.from(sig,'hex'),Buffer.from(proof(secret,uid,sid,deadline,review),'hex'));
}
