import {merchantOrders} from './merchant-orders.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {check,scope,execute,reads,digest,changeHash,root,uuid} from './protocol.mjs';
const migrations=[
 `create table documents(path text,id text,body text not null check(json_valid(body)),primary key(path,id)) strict;
 create table meta(k text primary key,v text not null) strict;
 create table outbox(seq integer primary key autoincrement,id text unique,event text not null,tries integer default 0,due integer default 0,status text default 'queued') strict;
 create table finance(id text primary key,kind text,entry text) strict;
 create table payments(sale text,method text,paise integer,reference text unique,primary key(sale,method)) strict;`,
 `create table print_log(id integer primary key,at text,receipt text,printer text,outcome text) strict;
 create table acknowledgements(id text primary key,proof text not null) strict;`,
 `create table keypad(product text primary key,code text unique not null) strict;`,
 `create table merchant_orders(id text primary key,cart text not null,staff text not null,state text not null) strict;`
];
export function terminal(file,mode){
 const db=new DatabaseSync(file);
 db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA foreign_keys=ON');
 const version=db.prepare('pragma user_version').get().user_version;
 check(version<=migrations.length);
 for(let i=version;i<migrations.length;i++)db.exec('BEGIN IMMEDIATE;'+migrations[i]+'PRAGMA user_version='+(i+1)+';COMMIT');
 check(db.prepare('pragma quick_check').get().quick_check==='ok');
 const get=k=>db.prepare('select v from meta where k=?').get(k)?.v;
 const set=(k,v)=>db.prepare('insert into meta values(?,?) on conflict(k) do update set v=excluded.v').run(k,String(v));
 if(mode){
  check(['training','acceptance','commercial'].includes(mode));
  const existing=get('mode');
  // Pre-v0.2.3 profiles could only be training or isolated test profiles.
  const previous=existing??(get('sample')?'training':get('device')?'acceptance':mode);
  if(previous!==mode){db.close();throw Error('Database mode mismatch')}
  if(!existing)set('mode',mode);
 }
 if(!get('device'))set('device',randomUUID());
 const put=(p,id,b,replace=false)=>{
  db.prepare('insert into documents values(?,?,?)'+(replace?' on conflict(path,id) do update set body=excluded.body':'')).run(p,id,JSON.stringify(b));
  if(p===root+'/sales')for(const pay of b.paymentSplits)db.prepare('insert into payments values(?,?,?,?) on conflict(sale,method) do nothing').run(id,pay.method,pay.amountPaise,pay.reference||null);
 };
 const client={query(sql,[,,p,id,body]){
  if(sql.startsWith('insert into pos.checkout_candidate_documents(')){
   put(p,id,JSON.parse(body),sql.includes('on conflict'));return {rows:[]};
  }
  let rows;
  if(sql.startsWith('select body from pos.checkout_candidate_documents '))rows=db.prepare('select body from documents where path=? and id=?').all(p,id);
  else if(sql.startsWith('select document_id,body from pos.checkout_candidate_documents '))rows=db.prepare('select id document_id,body from documents where path=? order by id limit ?').all(p,id);
  else throw Error('Unsupported local repository operation');
  return {rows:rows.map(r=>({...r,body:JSON.parse(r.body)}))};
 }};
 let tail=Promise.resolve();
 const serial=f=>{const task=tail.then(f);tail=task.catch(()=>{});return task};
 async function transaction(f){
  db.exec('BEGIN IMMEDIATE');
  try{const result=await f();db.exec('COMMIT');return result}catch(e){db.exec('ROLLBACK');throw e}
 }
 const head=()=>db.prepare('select * from outbox order by seq limit 1').get();
 const merchant=merchantOrders({db,get,serial,head,transaction});
 async function run(a,command,now=Date.now(),verify,reserve){
  if(['paytmOrder','paytmStatus'].includes(command.op))return merchant.request(a,command,now,reserve);
  if(merchant.linked()&&command.op==='checkout'&&command.input.payments.some(p=>p.method==='UPI')){
   const result=await merchant.request(a,{op:'paytmStatus',input:command.input},now);
   check(result.verified&&result.reference===command.input.payments.find(p=>p.method==='UPI').reference,'UPI requires an online verified transaction');
   verify=async()=>true;
   now=Date.now();
  }
  return serial(()=>transaction(async()=>{
   scope(a);
   check(now>=Number(get('last')||0)&&now>=a.issued&&now<a.until&&a.until-a.issued<=8*3600000,'Offline authorization expired');
   set('last',now);
   check(head()?.status!=='conflict'||reads.has(command.op),'Sync conflict. Stop and reconcile.');
   if(command.op==='checkout')merchant.commit(a,command.input);
   const event={eventId:randomUUID(),at:new Date(now).toISOString(),actor:a.userId,role:a.role,device:get('device'),command};
   const value=await execute(client,a,event,verify);
   if(command.op==='finance'){
    const prior=db.prepare('select entry from finance where id=?').get(value.idempotencyKey);
    if(prior){check(digest(JSON.parse(prior.entry))===digest(value));return {duplicate:true}}
    db.prepare('insert into finance values(?,?,?)').run(value.idempotencyKey,value.entryType,JSON.stringify(value));
    event.hash=digest(value);
   }else{
    if(command.op==='state'){
     const products=value.result.products;
     const byId=new Map(db.prepare('select product,code from keypad').all().map(r=>[r.product,r.code]));
     const used=new Set(byId.values());
     const save=(p,code)=>{
      db.prepare('insert into keypad values(?,?)').run(p.id,code);used.add(code);byId.set(p.id,code);
     };
     const active=[...products].sort((a,b)=>a.id.localeCompare(b.id,'en'));
     for(const p of active){
      const code=[p.sku,p.id].find(v=>/^[0-8][0-9]$/.test(v));
      if(code&&!byId.has(p.id)&&!used.has(code))save(p,code);
     }
     const free=Array.from({length:90},(_,i)=>String((i+1)%90).padStart(2,'0')).filter(c=>!used.has(c));
     for(const p of active){
      if(!byId.has(p.id)&&free.length)save(p,free.shift());
      p.terminalCode=byId.get(p.id);
     }
    }
    if(!value.changes.length)return value.result;
    event.hash=changeHash(value.changes);
   }
   db.prepare('insert into outbox(id,event) values(?,?)').run(event.eventId,JSON.stringify(event));
   return command.op==='finance'?value:value.result;
  }));
 }
 // A partial catalogue must never become visible between pages.
 async function pull(send){
  const base=await serial(()=>get('cursor')||'0');
  let cursor=base;
  const changes=[];
  for(let page=0;page<100;page++){
   const reply=await send({op:'pull',device:get('device'),cursor});
   check(Array.isArray(reply.rows)&&/^\d+$/.test(reply.cursor)&&BigInt(reply.cursor)>=BigInt(cursor));
   check(!reply.more||reply.cursor!==cursor);
   changes.push(...reply.rows);cursor=reply.cursor;
   if(!reply.more)return serial(()=>transaction(()=>{
    // A cash sale committed while the request was in flight takes priority.
    if(head()||(get('cursor')||'0')!==base)return 'deferred';
    for(const {path,id,body,removed} of changes){
     if(removed)db.prepare('delete from documents where path=? and id=?').run(path,id);
     else put(path,id,body,true);
    }
    set('cursor',cursor);merchant.bind(send);return 'pulled';
   }));
  }
  throw Error('Review pull capacity');
 }
 let syncing=false;
 async function sync(send,now=Date.now()){
  if(syncing)return 'busy';
  syncing=true;
  let row;
  try{
   row=await serial(head);
   if(!row)return await pull(send);
   if(row.status==='conflict'||row.due>now)return row.status;
   const event=JSON.parse(row.event);
   const reply=await send({op:'push',event});
   return await serial(()=>transaction(()=>{
    check(head()?.id===row.id);
    if(reply.conflict){db.prepare("update outbox set status='conflict' where id=?").run(row.id);return 'conflict'}
    check(reply.id===row.id&&reply.proof===digest(event));
    db.prepare('insert into acknowledgements values(?,?)').run(row.id,reply.proof);
    db.prepare('delete from outbox where id=?').run(row.id);
    return 'acknowledged';
   }));
  }catch{
   if(row)await serial(()=>db.prepare('update outbox set tries=tries+1,due=? where id=?').run(now+Math.min(300000,1000*2**Math.min(10,row.tries))+Math.floor(Math.random()*500),row.id));
   return 'offline';
  }finally{syncing=false}
 }
 function backup(dest){return serial(()=>{db.prepare('VACUUM INTO ?').run(dest);return dest})}
 return {db,run,serial,pull,sync,backup,transaction,head,get,set,put,close:()=>db.close()};
}
