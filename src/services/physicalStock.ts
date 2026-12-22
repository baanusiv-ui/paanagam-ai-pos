import {createHash} from 'node:crypto';
import type {createOpeningStore} from './posSqlCheckoutStore';
import type {Ingredient,PurchaseBatch} from '../types/domain';
import {snapshotStock,submitStockAudit,planStockAuditApproval,type AuditCountInput} from '../engines/stockAuditEngine';
import {assertInventoryBaseline,reconcileInventoryBaseline} from './posInventoryBaseline';
import {istDateKey} from '../utils/navigation';

type Store=ReturnType<typeof createOpeningStore>;
type Scope=Parameters<typeof createOpeningStore>[1];
type Request={action:'submit'|'approve'|'reject';key:string;revision?:string;counts?:AuditCountInput[];note?:string};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const requireAudit=(ok:unknown)=>{if(!ok)throw Error('Stock review rejected. Verify permissions, quantities and current revision.');};
const keyPattern=/^[a-zA-Z0-9_-]{8,64}$/;

// Read and reconcile in one serializable outlet transaction. Submission and
// decision have separate immutable keys; an approval never edits the submission.
export async function physicalStock(db:Store,scope:Scope,input?:Request){
 const branchId=scope.outletId,uid=scope.userId;
 requireAudit(db.opening&&scope.ok&&scope.aal==='aal2'&&['OWNER','BRANCH_MANAGER'].includes(scope.role));
 db.assertActor({uid,branchId,role:scope.role});
 const root=db.collection('posInventory').doc(branchId);
 return db.runTransaction(async tx=>{
  const user=(await tx.get(db.collection('users').doc(uid))).data();
  const outlet=(await tx.get(db.collection('branches').doc(branchId))).data();
  requireAudit(outlet?.active===true&&user?.active===true&&user.uid===uid&&user.role===scope.role&&user.branchId===branchId);
  const records=root.collection('stockReviews');
  const list=async<T>(collection:ReturnType<Store['collection']>,limit:number)=>{
   const snap=await tx.get(collection.limit(limit+1));
   requireAudit(snap.size<=limit);
   return snap.docs.map(d=>{
    const body=d.data();
    requireAudit(body.id===undefined||body.id===d.id);
    return {...body,id:d.id} as T;
   });
  };
  const manifest=(await tx.get(root)).data();
  const ingredients=await list<Ingredient>(db.collection('ingredients'),500);
  const lots=await list<PurchaseBatch>(root.collection('lots'),1000);
  const baseline=assertInventoryBaseline(manifest,branchId,ingredients,lots);
  const now=new Date().toISOString(),day=istDateKey(now);
  const snapshot=snapshotStock(ingredients,lots,branchId,day);
  const revision=digest([day,baseline.digest]);
  if(!input){
   const events=await list<any>(records,1000);
   const decisions=new Map(events.filter(e=>e.kind==='DECISION').map(e=>[e.key,e]));
   const history=events.filter(e=>e.kind==='COUNT').map(e=>{
    const decision=decisions.get(e.key);
    return {key:e.key,at:e.at,by:e.by,rows:e.rows,status:decision?.status??'SUBMITTED',
     reviewer:decision?.by,reviewedAt:decision?.at,note:decision?.note,
     canReview:!decision&&scope.role==='OWNER'&&uid!==e.by,stale:e.revision!==revision};
   }).sort((a,b)=>b.at.localeCompare(a.at));
   return {revision,history,items:snapshot.map(({ingredientId,name,unit,systemQty})=>({ingredientId,name,unit,systemQty}))};
  }
  requireAudit(typeof input.key==='string'&&keyPattern.test(input.key));
  const key=input.key,countId='count_'+key,decisionId='decision_'+key;
  const count=(await tx.get(records.doc(countId))).data();
  const decision=(await tx.get(records.doc(decisionId))).data();
  const prepare=(counts:AuditCountInput[],counter:string,createdAt:string)=>{
   requireAudit(Array.isArray(counts)&&counts.length>0&&counts.length<=500);
   for(const line of counts){
    const unit=snapshot.find(i=>i.ingredientId===line.ingredientId)?.unit;
    requireAudit(unit&&typeof line.reason==='string'&&line.reason.length<=250&&line.countedQty<=1e8&&
     (!['nos','pkt','tray','box'].includes(unit!)||Number.isInteger(line.countedQty)));
   }
   return submitStockAudit({id:countId,branchId,countedBy:counter,createdAt,day,notes:'',snapshot,counts,batches:lots});
  };
  if(input.action==='submit'){
   requireAudit(!count&&!decision&&input.revision===revision);
   requireAudit((await list<{kind:string}>(records,1000)).filter(e=>e.kind==='COUNT').length<500);
   const session=prepare(input.counts!,uid,now);
   const rows=session.rows.map(({fingerprint,...row})=>row);
   tx.create(records.doc(countId),{id:countId,key,branchId,kind:'COUNT',by:uid,at:now,revision,rows});
   return {status:'SUBMITTED'};
  }
  requireAudit(scope.role==='OWNER'&&count?.kind==='COUNT'&&count.branchId===branchId&&count.by!==uid&&!decision);
  const note=input.note;
  requireAudit(typeof note==='string'&&note.trim()&&note.length<=250&&['approve','reject'].includes(input.action));
  const approved=input.action==='approve';
  if(approved){
   requireAudit(count.revision===revision);
   const session=prepare(count.rows,count.by,count.at);
   const plan=planStockAuditApproval(session,lots,uid,day,now);
   const after=reconcileInventoryBaseline(branchId,ingredients,plan.batches);
   const loss=plan.movements.reduce((v,m)=>v+m.totalCostPaise,0);
   requireAudit(baseline.valuePaise-after.valuePaise===loss&&
    plan.journals.reduce((v,j)=>v+j.totalDebitPaise,0)===loss&&
    plan.journals.every(j=>j.totalDebitPaise===j.totalCreditPaise));
   const changed=new Set(plan.movements.map(m=>m.batchId));
   for(const lot of plan.batches)if(changed.has(lot.id))tx.set(root.collection('lots').doc(lot.id),lot);
   for(const [path,entries] of [['movements',plan.movements],['journals',plan.journals]] as const){
    for(const entry of entries){
     const id='audit_'+digest(entry.id);
     tx.create(root.collection(path).doc(id),{...entry,id,createdAt:now,...(path==='journals'?{date:now}:{})});
    }
   }
   if(changed.size)tx.set(root,{...manifest,...after});
  }
  const status=approved?'APPROVED':'REJECTED';
  tx.create(records.doc(decisionId),{id:decisionId,key,branchId,kind:'DECISION',by:uid,at:now,status,note:note!.trim()});
  return {status};
 });
}
