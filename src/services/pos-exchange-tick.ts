// Candidate-only scheduler controller. No timer or cloud job starts on import.
import {runPosSqlExchangeRehearsal} from './pos-sql-exchange-rehearsal';
type Pool=Parameters<typeof runPosSqlExchangeRehearsal>[0];
type Clock=()=>Date;
type Result=Awaited<ReturnType<typeof runPosSqlExchangeRehearsal>>;
const ist=(d:Date)=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const transient=(e:unknown)=>typeof e==='object'&&e!==null&&'code' in e&&['40001','40P01'].includes(String(e.code));
// Call on a trusted scheduler tick, not a browser or cashier request.
// This runner requires isolated candidate mode and explicit exchange enablement.
export function createPosExchangeTick({pool,clock=()=>new Date(),run=runPosSqlExchangeRehearsal}:{pool:Pool;clock?:Clock;run?:(p:Pool,d:string)=>Promise<Result>}){
 let running=false,lastSlot:string|undefined;
 return async function tick(){
  if((process.env.NODE_ENV!=='test'&&process.env.POS_EXPRESS_CANDIDATE!=='1')||process.env.PAANAGAM_SUPABASE_CANDIDATE!=='1'||process.env.POS_PBOS_EXCHANGE_REHEARSAL!=='1')return {state:'disabled' as const};
  const now=clock();if(!Number.isFinite(now.getTime()))throw Error('Invalid scheduler clock');
  const day=ist(now),slot=String(Math.floor(now.getTime()/900000));
  if(running)return {state:'busy' as const};
  if(lastSlot===slot)return {state:'already_run' as const,day};
  running=true;
  try{
   // Retry only definitive transaction rollback errors. Ambiguous network/commit
   // errors are reported; the next scheduled reconciliation is idempotent.
   for(let attempt=0;attempt<3;attempt++){
    try{const result=await run(pool,day);lastSlot=slot;return {state:'complete' as const,day,result};}
    catch(e){if(!transient(e)||attempt===2)return {state:'reconciliation_required' as const,day};}
   }
   return {state:'reconciliation_required' as const,day};
  }finally{running=false;}
 };
}
