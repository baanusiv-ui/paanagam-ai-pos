import {createHash,randomUUID} from 'node:crypto';
import type {Firestore,Transaction} from 'firebase-admin/firestore';
import type {Ingredient,PurchaseBatch,UserRole} from '../types/domain';
import {canAccessModule,canManageWastageAndStock,canViewFinancialSecrets} from '../utils/rbac';
import {canApprovePurchase} from '../engines/procurementEngine';
import {snapshotStock,submitStockAudit,planStockAuditApproval} from '../engines/stockAuditEngine';
import type {AuditSnapshotRow,StockAuditSession} from '../engines/stockAuditEngine';
import {istDateKey} from '../utils/navigation';
import {assertInventoryBaseline,InventoryBaselineManifest} from './posInventoryBaseline';
import {ProcurementError} from './posProcurementRepository';
type Actor={uid:string;role:UserRole;branchId:string};
type Session={id:string;branchId:string;countedBy:string;createdAt:string;day:string;baselineDigest:string;status:'DRAFT'|'SUBMITTED'|'APPROVED_PENDING_POSTING'|'REJECTED';snapshot:AuditSnapshotRow[];audit?:StockAuditSession;reviewedBy?:string;reviewNote?:string;reviewedAt?:string};
const fail=(status:number,message:string):never=>{throw new ProcurementError(status,message);};
const validId=(s:unknown):s is string=>typeof s==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const obj=(s:unknown):Record<string,unknown>=>s&&typeof s==='object'&&!Array.isArray(s)?s as Record<string,unknown>:fail(400,'Expected command object.');
const str=(s:unknown,max=500):string=>typeof s==='string'&&s.length<=max?s:fail(400,'Invalid text field.');
export function publicStockAudit(s:Session,financial:boolean){
 const {snapshot,audit,...metadata}=s;
 const cleanSnapshot=snapshot.map(({fingerprint,...r})=>r);
 const cleanRows=audit?.rows.map(({fingerprint,lossPaise,...r})=>({...r,...(financial?{lossPaise}:{})}));
 return {...metadata,snapshot:cleanSnapshot,...(audit?{rows:cleanRows,notes:audit.notes}:{})};
}
export class PosStockAuditRepository{
 constructor(private db:Firestore){}
 private root(a:Actor){return this.db.collection('posInventory').doc(a.branchId);}
 private async authorize(tx:Transaction,a:Actor){
  if(!validId(a.uid)||!validId(a.branchId)||a.branchId==='ALL'||!canAccessModule(a.role,'inventory')||!canManageWastageAndStock(a.role))fail(403,'Authorized stock role required.');
  const u=await tx.get(this.db.collection('users').doc(a.uid)),b=await tx.get(this.db.collection('branches').doc(a.branchId));
  const p=u.data();
  if(!p||p.uid!==a.uid||p.active!==true||p.role!==a.role||p.branchId!==a.branchId||b.data()?.active!==true)fail(403,'Active staff membership and assigned outlet required.');
 }
 private async baseline(tx:Transaction,a:Actor){
  const root=this.root(a),manifest=await tx.get(root),master=await tx.get(this.db.collection('ingredients').limit(501)),lots=await tx.get(root.collection('lots').limit(1001));
  if(master.size>500||lots.size>1000)fail(409,'Inventory baseline exceeds supported review limits.');
  const ingredients=master.docs.map(d=>({...d.data(),id:d.id} as Ingredient)),batches=lots.docs.map(d=>({...d.data(),id:d.id} as PurchaseBatch));
  try{const verified=assertInventoryBaseline(manifest.data() as InventoryBaselineManifest|undefined,a.branchId,ingredients,batches);return {ingredients,batches,digest:verified.digest};}catch(e){return fail(409,e instanceof Error?e.message:'Inventory reconciliation required.');}
 }
 async read(a:Actor){
  return this.db.runTransaction(async tx=>{
   await this.authorize(tx,a);
   const baseline=await this.baseline(tx,a);
   const docs=await tx.get(this.root(a).collection('audits').orderBy('createdAt','desc').limit(100));
   return {baselineDigest:baseline.digest,sessions:docs.docs.map(d=>d.data() as Session).filter(s=>s.countedBy===a.uid||canApprovePurchase(a.role)).map(s=>publicStockAudit(s,canViewFinancialSecrets(a.role)))};
  });
 }
 async execute(a:Actor,key:string,raw:unknown){
  if(!validId(key)||key.length<16)fail(400,'Valid command key required.');
  const c=obj(raw),payload=JSON.stringify(c);
  if(Buffer.byteLength(payload,'utf8')>64000)fail(400,'Command too large.');
  const hash=createHash('sha256').update(payload).digest('hex'),now=new Date().toISOString(),day=istDateKey(now),id=randomUUID();
  return this.db.runTransaction(async tx=>{
   await this.authorize(tx,a);
   const root=this.root(a),ackRef=root.collection('auditCommands').doc(key),ack=await tx.get(ackRef);
   if(ack.exists){const d=ack.data()!;if(d.actorUid!==a.uid||d.hash!==hash)fail(409,'Command key already used.');return {ok:true,id:String(d.sessionId),deduplicated:true};}
   const base=await this.baseline(tx,a);
   let next:Session;
   if(c.kind==='START'){
    const snapshot=snapshotStock(base.ingredients,base.batches,a.branchId,day);
    if(!snapshot.length||Buffer.byteLength(JSON.stringify(snapshot),'utf8')>350000)fail(409,'Inventory count snapshot empty or too large.');
    next={id,branchId:a.branchId,countedBy:a.uid,createdAt:now,day,baselineDigest:base.digest,status:'DRAFT',snapshot};
   }else{
    if(!validId(c.id))return fail(400,'Invalid audit ID.');
    const existing=await tx.get(root.collection('audits').doc(c.id));
    if(!existing.exists)return fail(404,'Audit session not found.');
    const s=existing.data() as Session;
    if(s.branchId!==a.branchId)fail(403,'Audit scope mismatch.');
    if(c.kind==='REJECT'){
     if(!canApprovePurchase(a.role)||s.countedBy===a.uid||s.status!=='SUBMITTED')fail(403,'Independent manager review required.');
     const reason=str(c.reason).trim();if(!reason)fail(400,'Rejection reason required.');
     next={...s,status:'REJECTED',reviewNote:reason,reviewedBy:a.uid,reviewedAt:now};
    }else{
     if(s.baselineDigest!==base.digest||s.day!==day)fail(409,'Stock baseline or count day changed. Start a fresh count.');
     if(c.kind==='SUBMIT'){
      if(s.countedBy!==a.uid||s.status!=='DRAFT')fail(403,'Only the counter may submit this draft.');
      if(!Array.isArray(c.counts)||!c.counts.length||c.counts.length>500)fail(400,'Provide 1–500 count rows.');
      const counts=(c.counts as unknown[]).map(raw=>{const r=obj(raw);if(!validId(r.ingredientId)||typeof r.countedQty!=='number')return fail(400,'Invalid count row.');return {ingredientId:r.ingredientId,countedQty:r.countedQty,reason:str(r.reason??'')};});
      const audit=submitStockAudit({id:s.id,branchId:a.branchId,countedBy:a.uid,day,createdAt:now,notes:str(c.notes??'',1000),snapshot:s.snapshot,counts,batches:base.batches});
      next={...s,status:'SUBMITTED',audit};
     }else if(c.kind==='APPROVE'){
      if(!canApprovePurchase(a.role)||s.countedBy===a.uid||s.status!=='SUBMITTED'||!s.audit)return fail(403,'Independent manager review required.');
      // Revalidate current lots, shortages and balanced journal plan. No stock or journal writes.
      planStockAuditApproval(s.audit,base.batches,a.uid,day,now);
      next={...s,status:'APPROVED_PENDING_POSTING',reviewedBy:a.uid,reviewedAt:now};
     }else return fail(400,'Unsupported stock audit command.');
    }
   }
   if(Buffer.byteLength(JSON.stringify(next),'utf8')>600000)fail(409,'Audit record exceeds safe storage size.');
   tx.set(root.collection('audits').doc(next.id),next);
   tx.create(ackRef,{actorUid:a.uid,hash,sessionId:next.id,createdAt:now});
   return {ok:true,id:next.id,deduplicated:false};
  }).catch(e=>{if(e instanceof ProcurementError)throw e;throw new ProcurementError(409,'Stock audit could not be acknowledged; retry the identical command or reconcile the server record.');});
 }
}
