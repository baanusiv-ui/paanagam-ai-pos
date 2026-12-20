import {createHash} from 'node:crypto';
import {cashierCommand} from '../src/services/expressCandidate.ts';
import {assertCommercialOpening,commercialOpeningAt} from '../src/services/zeroOpening.ts';
import {allowsRegisterSession} from '../src/services/posSqlCheckoutStore.ts';
import {parseEntryInput,istToday} from '../src/services/ownerFinanceModel.ts';
export const outlet='branch_valayapatty', org='paanagam', root='posInventory/'+outlet;
export const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(v);
export function check(value,msg='Review required'){if(!value)throw Error(msg)}
export const digest=value=>createHash('sha256').update(JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
export function scope(a){
 check(a?.ok===true&&a.organizationId===org&&a.outletId===outlet&&a.userId&&allowsRegisterSession(a.role,a.aal),'Access expired');
}
export const reads=new Set(['state','billingMenu','stock','movements','reconcile','workspace','menuDisplay','catalogue']);
const writes=new Set(['open','close','hold','retrieve','discard','checkout','recordRefund','receive','saveMenuDisplay','savePrinter','editCatalogue','finance']);
export async function execute(client,a,event,upiVerifier){
 scope(a);
 const {command,at,eventId}=event;
 const {op,input}=command;
 check(uuid(eventId)&&event.actor===a.userId&&event.role===a.role&&new Date(at).toISOString()===at);
 check(reads.has(op)||writes.has(op),'Online management required');
 assertCommercialOpening(op,Date.parse(at));
 if(op==='open')check(uuid(input.requestId));
 if(op==='editCatalogue')check(a.role==='OWNER'&&a.aal==='aal2'&&!input?.importPrepared);
 if(op==='finance'){
  check(a.role==='OWNER'&&a.aal==='aal2'&&!input.attachment&&!input.confirmDuplicate);
  return parseEntryInput(input,istToday(Date.parse(at)));
 }
 if(op==='checkout'){
  const payments=input.payments;
  check(Array.isArray(payments)&&payments.length>=1&&payments.length<=2&&payments.every(p=>['CASH','UPI'].includes(p.method))&&new Set(payments.map(p=>p.method)).size===payments.length,'Use cash or verified UPI');
  if(payments.some(p=>p.method==='UPI'))check(await upiVerifier?.(input),'UPI requires an online verified transaction');
 }
 // POS repository transactions are nested in one outer transaction per event.
 const changes=[];
 const pool={connect:async()=>({release(){},query:async(sql,args)=>{
  if(/^(BEGIN |COMMIT$|ROLLBACK$)/.test(sql))return {rows:[]};
  check(args[0]===org&&args[1]===outlet);
  if(sql.startsWith('insert into ')){
   check(!reads.has(op));
   changes.push([args[2],args[3],JSON.parse(args[4])]);
  }
  return client.query(sql,args);
 }})};
 const result=await cashierCommand(pool,a,command,{at,eventId});
 if(op==='state'&&Date.parse(at)<Date.parse(commercialOpeningAt)){
  result.commercialOpeningAt=commercialOpeningAt;
  result.openingDelayMs=Date.parse(commercialOpeningAt)-Date.parse(at);
 }
 return {result,changes};
}
// The server validates the MAC. Do not serialize signed opening material or broker keys to clients.
export function terminalBaseline(b){
 if(!b?.opening)return b;
 const {opening,openingMode,approvalMode,...rest}=b;
 return {...rest,verifiedOpening:true};
}
export const changeHash=changes=>digest(changes.map(([path,id,body])=>[path,id,path==='posInventory'?terminalBaseline(body):body]).sort(([p,i],[q,j])=>(p+'/'+i).localeCompare(q+'/'+j,'en')));
