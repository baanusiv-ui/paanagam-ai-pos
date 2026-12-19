import {randomUUID} from 'node:crypto';
import {check,org,outlet,uuid} from '../desktop/protocol.mjs';
import {commercialOpeningAt} from '../src/services/zeroOpening.ts';

const keys=[org,outlet];
const ref=s=>typeof s==='string'&&/^[A-Za-z0-9_.:/-]{5,120}$/.test(s);
export async function authority(c,a,req,device,mode,now,enabled){
 const owner=a.role==='OWNER'&&a.aal==='aal2';
 const {op}=req;
 const row=(await c.query('select * from pos.desktop_terminal where organization_id=$1 and outlet_id=$2 for update',keys)).rows[0];
 const current=row?.device===device&&row.mode===mode;
 const audit=(action,expires=null,previous=null)=>c.query(
  'insert into pos.desktop_history(organization_id,outlet_id,device,action,staff,at,expires,evidence,previous,event_id) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',
  [...keys,device,action,a.userId,new Date(now),expires,ref(req.evidence)?req.evidence:null,previous,randomUUID()]);
 if(op==='enroll'){
  check(owner&&(!row||current&&!row.revoked_at));
  if(!row){
   await c.query('insert into pos.desktop_terminal(organization_id,outlet_id,device,mode,approved_by) values($1,$2,$3,$4,$5)',[...keys,device,mode,a.userId]);
   await audit('enroll');
  }
  return {mode,device,enrolled:true};
 }
 if(op==='replace'){
  check(owner&&row?.mode===mode&&row.revoked_at&&uuid(req.previous)&&req.previous===row.device&&device!==row.device&&
   ref(req.evidence)&&req.queueReconciled===true&&req.previousRetired===true&&
   (!row.lease_until||now>=Date.parse(row.lease_until)+60000));
  const pending=await c.query(`select 1 from pos.checkout_candidate_documents where organization_id=$1 and outlet_id=$2 and
    ((collection_path='shifts' and body->>'status' in ('OPEN','REOPENED')) or
    (collection_path='posInventory/branch_valayapatty/heldBills' and body->>'resolvedAt' is null)) limit 1`,keys);
  check(!pending.rows.length);
  await audit('replace',null,row.device);
  await c.query('update pos.desktop_terminal set device=$3,approved_by=$4,approved_at=now(),revoked_at=null,lease_until=null where organization_id=$1 and outlet_id=$2',[...keys,device,a.userId]);
  return {mode,device,enrolled:true};
 }
 check(current);
 if(op==='revoke'){
  check(owner&&ref(req.evidence));
  if(!row.revoked_at){
   await c.query('update pos.desktop_terminal set revoked_at=now() where organization_id=$1 and outlet_id=$2',keys);
   await audit('revoke');
  }
  return {revoked:true,offlineUntil:row.lease_until};
 }
 if(op==='status'){
  check(owner);
  const last=(await c.query('select count(*)::int as count,max(acknowledged_at) as latest from pos.desktop_ack where organization_id=$1 and outlet_id=$2 and device=$3',[...keys,device])).rows[0];
  return {mode,device,revoked:!!row.revoked_at,offlineUntil:row.lease_until,last};
 }
 if(row.revoked_at||!enabled||mode==='commercial'&&now<Date.parse(commercialOpeningAt))throw Object.assign(Error('Terminal unavailable'),{denied:true});
 if(op==='session'){
  const until=now+(a.role==='CASHIER'?8*3600000:900000);
  await audit('lease',new Date(until));
  await c.query('update pos.desktop_terminal set lease_until=greatest(lease_until,$3::timestamptz) where organization_id=$1 and outlet_id=$2',[...keys,new Date(until)]);
  return {mode,device,ok:true,role:a.role,aal:a.aal,userId:a.userId,name:a.name,organizationId:org,outletId:outlet,issued:now,until};
 }
 const at=op==='push'?Date.parse(req.event?.at):now;
 check(Number.isFinite(at)&&at<=now);
 const grant=await c.query(`select 1 from pos.desktop_history where organization_id=$1 and outlet_id=$2 and device=$3
  and staff=$4 and action='lease' and at<=$5 and expires>$5
  and exists(select 1 from pos.desktop_history where organization_id=$1 and outlet_id=$2 and device=$3 and staff=$4 and action='lease' and at<=$6 and expires>$6) limit 1`,[...keys,device,a.userId,new Date(at),new Date(now)]);
 if(!grant.rows.length)throw Object.assign(Error('Renew terminal grant'),{denied:true});
 return null;
}
