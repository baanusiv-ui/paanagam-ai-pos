import {deviceGrant} from '../../supabase-runtime/device-entry.mjs';
import {isAdminGrant} from '../../supabase-runtime/admin-grant.mjs';
import {googleSession} from '../../supabase-runtime/google-owner-authorization.mjs';
// The test factory and the explicitly enabled owner candidate share transaction semantics.
// Every query is scoped to the same organization and outlet. No runtime grant.
type Row={body:any;collection_path?:string;document_id?:string;opening_mode?:string;opening_state?:string;historical_import_required?:boolean;owner_approval_reference?:string};
type Client={query(sql:string,args?:unknown[]):Promise<{rows:Row[]}>;release(destroy?:boolean):void};
type Pool={connect():Promise<Client>};
export type CheckoutScope={organizationId:string;outletId:string;userId:string;role:string;ok:true};
type Doc={kind:'doc';collectionPath:string;id:string;collection:(name:string)=>Collection};
type Collection={kind:'collection';path:string;max:number;doc:(id:string)=>Doc;limit:(n:number)=>Collection};
type DocSnap={id:string;exists:boolean;data:()=>any};
type QuerySnap={docs:DocSnap[];size:number;empty:boolean};
type Tx={importMasters:(uid:string,deadline:number,payload:string,proof:string)=>void;openingScope():Promise<unknown>;hasOpeningActivity():Promise<boolean>;get(ref:Doc):Promise<DocSnap>;get(ref:Collection):Promise<QuerySnap>;getAll(...refs:Doc[]):Promise<DocSnap[]>;set(ref:Doc,data:object):void;create(ref:Doc,data:object):void};
const roots=new Set(['users','branches','posInventory','ingredients','bomRecipes','products','shifts','productionBatches','posProcurement']);
const nested=new Set(['upiPending','upiRefs','checkoutCommands','purchaseReceipts','imports','receiptOutbox','heldBills','sales','blindShiftCounts','lots','finishedGoods','journals','movements','adjustmentReviews','shiftReconciliations','stockReviews','settings','productionCommands','packingCommands','packingRecords','refundCommands','refundRecords','firstShiftLifecycle','nextShiftLifecycle']);
const safe=(v:unknown,max=128):v is string=>typeof v==='string'&&v.length<=max&&/^[A-Za-z0-9_-]+$/.test(v);
function assertLocal(){if(process.env.NODE_ENV!=='test'||process.env.POS_SQL_CHECKOUT_REHEARSAL!=='1')throw Error('SQL checkout is restricted to isolated synthetic tests.');}
function encode(data:object){
 return JSON.stringify(data,(_key,value)=>{
  if(typeof value==='number'&&(!Number.isFinite(value)||(Number.isInteger(value)&&!Number.isSafeInteger(value))))throw Error('Unsafe SQL checkout numeric value.');
  return value;
 });
}
export function createPosSqlCheckoutStore(pool:Pool,scope:CheckoutScope){
 return scopedStore(pool,scope,assertLocal,false);
}
// Only verified register roles may enter the scoped store. Unknown assurance levels fail closed.
export function allowsRegisterSession(role:string,aal:string){
 if(role==='CASHIER'||role==='INVENTORY_MANAGER')return aal==='aal1'||aal==='aal2';
 return (role==='OWNER'||role==='BRANCH_MANAGER')&&aal==='aal2';
}
export function phoneRegisterStore(pool:Pool,scope:CheckoutScope & {aal:string;authenticationMethod?:string}){
 return scopedStore(pool,scope,()=>{
  if(scope.authenticationMethod!=='approved_phone'||scope.aal!=='phone'||scope.role!=='CASHIER'||!/^phone_[a-f0-9-]{36}$/.test(scope.userId)||
   scope.organizationId!=='paanagam'||scope.outletId!=='branch_valayapatty'||process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1'||
   process.env.POS_EXPRESS_CANDIDATE!=='1'||process.env.POS_WEB_COMMERCIAL_APPROVED!=='1')throw Error('Phone register unavailable');
 },true,false,undefined,undefined,true);
}
export function createOpeningStore(pool:Pool,scope:CheckoutScope & {aal:string}){
 function check(){
  if(process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1'||process.env.POS_EXPRESS_CANDIDATE!=='1'||
   !allowsRegisterSession(scope.role,scope.aal)||scope.organizationId!=='paanagam'||scope.outletId!=='branch_valayapatty')
   throw Error('Verified outlet membership required');
 }
 return scopedStore(pool,scope,check,true);
}
// Google writes are isolated by command. Settings cannot stage purchases or register records.
export function googleDashboardStore(pool:Pool,scope:CheckoutScope & {aal:string;authenticationMethod?:string},direct=false,settings?:'catalogue'|'editCatalogue'|'saveMenuDisplay',cash=false){
 const sid=googleSession(scope);
 return scopedStore(pool,scope,()=>{
  if(cash&&(settings||direct||process.env.POS_WEB_COMMERCIAL_APPROVED!=='1'))throw Error('Operation not permitted');
  if(!sid||googleSession(scope)!==sid||scope.role!=='OWNER'||scope.aal!=='aal1'||
   scope.organizationId!=='paanagam'||scope.outletId!=='branch_valayapatty')throw Error('Operation not permitted');
 },true,!cash&&!direct&&(!settings||settings==='catalogue'),sid,settings,cash);
}
// A retired cashier assignment is not an owner record. This exception only
// applies after private Google authorization, never to register sessions.
export function separateCashierRecord(db:{googleOwner:boolean},actor:{uid:string;branchId:string;role:string},
 user:{uid?:string;branchId?:string;role?:string;active?:boolean}|undefined|null){
 return db.googleOwner&&actor.role==='OWNER'&&(user===undefined||(
  user?.uid===actor.uid&&user.branchId===actor.branchId&&user.role==='CASHIER'&&user.active===false));
}
export function devicePurchaseStore(pool:Pool,scope:CheckoutScope,direct:boolean){
 const device=deviceGrant(scope);
 return scopedStore(pool,scope,()=>{
  if(!device||deviceGrant(scope)!==device||scope.role!=='OWNER'||scope.organizationId!=='paanagam'||scope.outletId!=='branch_valayapatty')throw Error('Authorized phone required');
 },true,!direct,device,undefined,false,true);
}
function scopedStore(pool:Pool,scope:CheckoutScope,assertLocal:()=>void,opening:boolean,readOnly=false,googleSid?:string,settings?:string,cash=false,androidDevice=false){
 assertLocal();
 if(scope?.ok!==true||!safe(scope.organizationId)||!safe(scope.outletId)||scope.outletId==='ALL'||!safe(scope.userId))throw Error('Invalid verified checkout scope.');
 const scopeArgs=[scope.organizationId,scope.outletId];
 function collection(path:string,max=501):Collection{
  const parts=path.split('/');
  if(!((parts.length===1&&roots.has(parts[0]))||(parts.length===3&&parts[0]==='posInventory'&&parts[1]===scope.outletId&&nested.has(parts[2]))))throw Error('Unsupported checkout collection.');
  return {kind:'collection',path,max,limit(n){if(!Number.isSafeInteger(n)||n<1||n>1001)throw Error('Unsupported checkout limit.');return collection(path,n);},
   doc(id){if(!safe(id,256)||(['branches','posInventory','posProcurement'].includes(path)&&id!==scope.outletId))throw Error('Invalid checkout document scope.');return {kind:'doc',collectionPath:path,id,collection(name){return collection(path+'/'+id+'/'+name);}};}};
 }
 const snapshot=(id:string,row?:Row):DocSnap=>({id,exists:!!row,data:()=>row?.body});
 async function runTransaction<T>(fn:(tx:Tx)=>Promise<T>):Promise<T>{
  assertLocal();const c=await pool.connect();let poisoned=false;
  try{
   await c.query(readOnly?'BEGIN ISOLATION LEVEL SERIALIZABLE READ ONLY':'BEGIN ISOLATION LEVEL SERIALIZABLE');
   const pending:{sql:string;args:unknown[]}[]=[];
   const get=async(ref:Doc|Collection):Promise<DocSnap|QuerySnap>=>{
    if(ref.kind==='doc'){
     const validated=collection(ref.collectionPath).doc(ref.id);
     const r=await c.query('select body from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and collection_path=$3 and document_id=$4',[...scopeArgs,validated.collectionPath,validated.id]);
     return snapshot(ref.id,r.rows[0]);
    }
    const validated=collection(ref.path).limit(ref.max);
    const r=await c.query('select document_id,body from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and collection_path=$3 order by document_id limit $4',[...scopeArgs,validated.path,validated.max]);
    const docs=r.rows.map(row=>snapshot(row.document_id!,row));return {docs,size:docs.length,empty:docs.length===0};
   };
   const stage=(ref:Doc,data:object,replace:boolean)=>{
    const v=collection(ref.collectionPath).doc(ref.id);
    if(googleSid&&cash){
     const allowed=['shifts','posInventory',...['sales','heldBills','checkoutCommands','journals','movements','lots','blindShiftCounts'].map(n=>'posInventory/'+scope.outletId+'/'+n)];
     if(!allowed.includes(v.collectionPath))throw Error('Cash register scope only');
    }else if(googleSid&&settings){
     const allowed=settings==='editCatalogue'?replace&&v.id==='opening_catalog':
      settings==='saveMenuDisplay'&&(replace?v.id==='display_menu':/^display_menu_audit_[0-9]+$/.test(v.id));
     if(!allowed||v.collectionPath!=='posInventory/'+scope.outletId+'/settings')throw Error('Settings scope only');
    }else if(googleSid){
     const allowed=replace?v.collectionPath==='posInventory'&&v.id===scope.outletId:
      ['lots','movements','journals','purchaseReceipts'].some(name=>v.collectionPath==='posInventory/'+scope.outletId+'/'+name);
     if(!allowed)throw Error('Direct purchases only');
    }
    const sql='insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values ($1,$2,$3,$4,$5::jsonb)'+(replace?' on conflict (organization_id,outlet_id,collection_path,document_id) do update set body=excluded.body,updated_at=now()':'');
    pending.push({sql,args:[...scopeArgs,v.collectionPath,v.id,encode(data)]});
   };
   const openingScope=async()=>{
    if(!opening)throw Error('Opening scope only');
    const result=await c.query('select opening_mode,opening_state,historical_import_required,owner_approval_reference from pos.opening_scope where organization_id=$1 and outlet_id=$2',scopeArgs);
    if(result.rows.length!==1)throw Error('Approved opening scope missing');
    return result.rows[0];
   };
   // Fail closed for any visible operational collection, including future
   // collection names. Master data and settings are not transactions.
   const hasOpeningActivity=async()=>{
    if(!opening)throw Error('Opening scope only');
    const result=await c.query("select document_id from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and collection_path not in ('users','branches','ingredients','bomRecipes','products','posProcurement','posInventory/'||$2||'/settings') limit 1",scopeArgs);
    return result.rows.length!==0;
   };
   const tx:Tx={importMasters(uid,deadline,payload,proof){
    if(cash||settings||!opening||scope.role!=='OWNER'||uid!==scope.userId)throw Error('Owner required');
    if(googleSid){
     if(pending.length)throw Error('Single purchase import required');
     pending.push({sql:androidDevice?"select pos_google.entry_purchase_v1($1,$2,$3,$4,decode($5,'hex'))":"select pos_google.confirm_purchase_v1($1,$2,$3,$4,decode($5,'hex'))",args:[uid,googleSid,deadline,payload,proof]});
     return;
    }
    pending.push({sql:"select pos.inventory_import_v1($1,$2,$3,decode($4,'hex'))",args:[uid,deadline,payload,proof]});
   },openingScope,hasOpeningActivity,get:get as Tx['get'],getAll:async(...refs)=>Promise.all(refs.map(async r=>await get(r) as DocSnap)),set:(r,d)=>stage(r,d,true),create:(r,d)=>stage(r,d,false)};
   const value=await fn(tx);if(readOnly&&pending.length)throw Error("Read only");if(googleSid&&pending.length){
    assertLocal();
    if(!cash&&!settings&&!pending[0].sql.startsWith(androidDevice?'select pos_google.entry_purchase_v1':'select pos_google.confirm_purchase_v1'))throw Error('Signed confirmation required');
   }
   for(const p of pending)await c.query(p.sql,p.args);
   await c.query('COMMIT');return value;
  }catch(e){try{await c.query('ROLLBACK')}catch{poisoned=true;}throw e;}finally{c.release(poisoned);}
 }
 return {opening,cash,googleOwner:!!googleSid||isAdminGrant(scope),collection,runTransaction,assertActor(actor:{uid:string;role:string;branchId:string}){assertLocal();if(actor.uid!==scope.userId||actor.role!==scope.role||actor.branchId!==scope.outletId)throw Error('Verified actor scope mismatch.');}};
}
