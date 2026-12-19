// Replays create rows transactionally. Delivery sees only committed rows.
// No receipt data, Supabase credentials or financial details are sent to the website.
import {notifyWebsiteMenuUpdated} from './menu-update-trigger.mjs';
import {runPosSqlExchangeRehearsal} from '../src/services/pos-sql-exchange-rehearsal.ts';

export async function deliverOne(pool,handlers){
 const row=(await pool.query(`with next as (
 select organization_id,outlet_id,event,kind from pos.desktop_delivery
 where completed is null and due<=now() order by due,event limit 1 for update skip locked)
 update pos.desktop_delivery d set due=now()+interval '3 minutes',attempts=d.attempts+1
 from next n where (d.organization_id,d.outlet_id,d.event,d.kind)=(n.organization_id,n.outlet_id,n.event,n.kind)
 returning d.organization_id,d.outlet_id,d.event,d.kind,d.attempts,d.business_day::text as day`)).rows[0];
 if(!row)return 'empty';
 let ok=false;
 try{ok=await handlers[row.kind](row.day)===true}catch{/* retry only the downstream projection */}
 await pool.query(`update pos.desktop_delivery set completed=case when $6 then now() else null end,
 due=now()+make_interval(secs=>least(3600,15*power(2,least(8,attempts)))::int)
 where organization_id=$1 and outlet_id=$2 and event=$3 and kind=$4 and attempts=$5`,
 [row.organization_id,row.outlet_id,row.event,row.kind,row.attempts,ok]);
 return ok?'complete':'pending';
}
export function startDelivery(pool){
 // Existing POS publisher writes only its aggregate exchange. PBOS owns its separate reader.
 // Always reconcile the original IST day. A later-day snapshot cannot acknowledge a backlog.
 const poll=async()=>{
  try{
   await deliverOne(pool,{
    menu:async()=>await notifyWebsiteMenuUpdated()==='refreshed',
    analytics:async day=>{await runPosSqlExchangeRehearsal(pool,day);return true}
   });
  }catch{console.warn('Desktop projection pending')}
  finally{setTimeout(poll,15000).unref()}
 };
 void poll();
}
