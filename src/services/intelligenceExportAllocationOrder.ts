import type {PurchaseBatch,StockMovement} from '../types/domain';
import type {ValuedFinishedLot} from '../engines/sharedFinishedStock';
import {getReferenceDateDay} from '../engines/fifoEngine';

type Lot={id:string;key:string;origin:string;expiry?:string;status?:string;initial:number;opening:boolean;supplier?:string;source?:string};
const MICRO=1e6;
function micros(n:number){
 const q=Math.round(n*MICRO);
 if(!Number.isFinite(n)||!Number.isSafeInteger(q)||Number(n.toFixed(6))!==n)throw Error('Invalid allocation quantity.');
 return BigInt(q);
}
function timestamp(v:string){
 if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(v)||!Number.isFinite(Date.parse(v)))throw Error('Invalid allocation timestamp.');
 getReferenceDateDay(v);
 return Date.parse(v);
}
const inbound=new Set(['GRN_IN','PRODUCTION_OUTPUT']);
const consumption=new Set(['POS_CONSUME','PRODUCTION_CONSUME','PACKING_CONSUME']);
function examine(lots:Lot[],movements:StockMovement[],finished:boolean){
 const byId=new Map(lots.map(l=>[l.id,l]));
 if(byId.size!==lots.length)throw Error('Duplicate allocation lot.');
 const origin=new Map(lots.map(l=>[l.id,timestamp(l.origin)]));
 const balances=new Map(lots.map(l=>[l.id,l.opening?micros(l.initial):0n]));
 for(const l of lots){
  if(micros(l.initial)<=0n)throw Error('Invalid initial lot quantity.');
  if(l.expiry&&(!/^\d{4}-\d{2}-\d{2}$/.test(l.expiry)||getReferenceDateDay(l.expiry)!==l.expiry))throw Error('Invalid allocation expiry.');
 }
 const groups=new Map<number,StockMovement[]>();
 for(const m of movements){
  const lot=m.batchId?byId.get(m.batchId):undefined;
  if(!lot||lot.key!==m.ingredientId||m.branchId!=='branch_valayapatty')throw Error('Foreign allocation movement.');
  const t=timestamp(m.createdAt);
  if(t<origin.get(lot.id)!)throw Error('Movement predates lot.');
  micros(m.qtyDeltaBase);
  const group=groups.get(t)??[];group.push(m);groups.set(t,group);
 }
 let comparedGroupCount=0,potentialOrderMismatchCount=0,ambiguousGroupCount=0,invalidBalanceGroupCount=0;
 // Replay only a diagnostic assumption: current status reflects historical status.
 // Neither current status nor aggregate same-time movement groups prove actual
 // past eligibility, transaction order, or full source coverage.
 for(const [time,events] of [...groups].sort((a,b)=>a[0]-b[0])){
  const day=getReferenceDateDay(new Date(time).toISOString());
  const keys=[...new Set(events.filter(m=>consumption.has(m.movementType)).map(m=>m.ingredientId))];
  for(const key of keys){
   const related=events.filter(m=>m.ingredientId===key);
   const takes=related.filter(m=>consumption.has(m.movementType));
   const resale=takes.filter(m=>m.idempotencyKey.startsWith('RESALE:'));
   const suppliers=new Set(resale.map(m=>byId.get(m.batchId!)!.supplier));
   const allResale=resale.length===takes.length;
   // Do not guess order among simultaneous mixed-scope operations or receipts.
   if(related.some(m=>!consumption.has(m.movementType))||
      (!finished&&resale.length>0&&(!allResale||suppliers.size!==1||suppliers.has(undefined)))||
      takes.some(m=>micros(m.qtyDeltaBase)>=0n)){
    ambiguousGroupCount++;continue;
   }
   const scope=(l:Lot)=>l.key===key&&(!allResale||finished||(l.supplier===[...suppliers][0]&&l.source==='PURCHASE'));
   const eligible=lots.filter(l=>scope(l)&&origin.get(l.id)!<=time&&(l.status??'ACTIVE')==='ACTIVE'&&(!l.expiry||l.expiry>=day)&&(balances.get(l.id)??0n)>0n)
    .sort((a,b)=>(a.expiry??'9999-12-31').localeCompare(b.expiry??'9999-12-31')||origin.get(a.id)!-origin.get(b.id)!||a.id.localeCompare(b.id));
   const actual=new Map<string,bigint>();
   for(const m of takes)actual.set(m.batchId!,(actual.get(m.batchId!)??0n)-micros(m.qtyDeltaBase));
   let need=[...actual.values()].reduce((n,q)=>n+q,0n);
   const expected=new Map<string,bigint>();
   for(const lot of eligible){if(need<=0n)break;const available=balances.get(lot.id)!;const take=available<need?available:need;expected.set(lot.id,take);need-=take;}
   comparedGroupCount++;
   if(need!==0n||[...new Set([...actual.keys(),...expected.keys()])].some(id=>(actual.get(id)??0n)!==(expected.get(id)??0n)))potentialOrderMismatchCount++;
  }
  const touched=new Set<string>();
  for(const m of events){const id=m.batchId!;balances.set(id,balances.get(id)!+micros(m.qtyDeltaBase));touched.add(id);}
  if([...touched].some(id=>balances.get(id)!<0n||balances.get(id)!>micros(byId.get(id)!.initial)))invalidBalanceGroupCount++;
 }
 return {comparedGroupCount,potentialOrderMismatchCount,ambiguousGroupCount,invalidBalanceGroupCount};
}
export function assessAllocationOrder(input:{rawLots:PurchaseBatch[];finishedLots:ValuedFinishedLot[];rawMovements:StockMovement[];finishedMovements:StockMovement[]}){
 if(input.rawLots.length>1000||input.finishedLots.length>500||input.rawMovements.length+input.finishedMovements.length>5000)throw Error('Allocation evidence exceeds capacity.');
 const raw=examine(input.rawLots.map(l=>({id:l.id,key:l.ingredientId,origin:l.receivedAt,expiry:l.expiryDate,status:l.status,initial:l.initialQty,opening:l.sourceType==='OPENING',supplier:l.supplierId,source:l.sourceType})),input.rawMovements,false);
 const finished=examine(input.finishedLots.map(l=>({id:l.id,key:l.productId,origin:l.producedAt,expiry:l.expiryDate,status:l.status,initial:l.initialQty,opening:false})),input.finishedMovements,true);
 return {status:'conditional_allocation_order_comparison' as const,raw,finished,hasPotentialMismatches:[raw,finished].some(r=>r.potentialOrderMismatchCount>0||r.invalidBalanceGroupCount>0),requiresHistoricalStatusEvidence:true as const,requiresTransactionOrderEvidence:true as const,fifoFefoSequenceVerified:false as const,authoritative:false as const};
}
