// Candidate aggregation: no event identifiers or personal data cross the exchange.
import {istDateKey} from '../utils/navigation';
import type {Sale} from '../types/domain';
import type {LedgerRefund} from '../engines/sharedLedgerReport';
export type HourRow={hour:number;bills:number;refundEvents:number;grossCollectedPaise:number;refundPaise:number;netCollectionsPaise:number};
const integer=(n:unknown):n is number=>typeof n==='number'&&Number.isSafeInteger(n);
const hourAt=(s:string)=>Number(new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'}).format(new Date(s)));
export function projectCandidateHours(day:string,sales:Sale[],refunds:LedgerRefund[]):HourRow[]{
 const map=new Map<number,HourRow>();
 function add(time:string,total:number,refund:boolean){
  const date=istDateKey(time);if(!date||!integer(total)||total<0)throw Error('Invalid reconciled hourly event');
  if(date!==day)return;
  const hour=hourAt(time);if(!integer(hour)||hour<0||hour>23)throw Error('Invalid IST hour');
  const row=map.get(hour)??{hour,bills:0,refundEvents:0,grossCollectedPaise:0,refundPaise:0,netCollectionsPaise:0};
  if(refund){row.refundEvents++;row.refundPaise+=total;}else{row.bills++;row.grossCollectedPaise+=total;}
  row.netCollectionsPaise=row.grossCollectedPaise-row.refundPaise;
  if(![row.grossCollectedPaise,row.refundPaise,row.netCollectionsPaise].every(integer))throw Error('Unsafe hourly amount');
  map.set(hour,row);
 }
 for(const s of sales)add(s.createdAt,s.totalPaise,false);
 for(const r of refunds)add(r.createdAt,r.totalPaise,true);
 return [...map.values()].sort((a,b)=>a.hour-b.hour);
}
export function validateCandidateHours(value:unknown,totals:{bills:number;refundEvents:number;grossCollectedPaise:number;refundPaise:number;netCollectionsPaise:number}):HourRow[]|null{
 if(value===null||value===undefined)return null;
 if(!Array.isArray(value)||value.length>24)throw Error('Invalid hourly coverage');
 const keys=['hour','bills','refundEvents','grossCollectedPaise','refundPaise','netCollectionsPaise'] as const,seen=new Set<number>();
 const sums={bills:0,refundEvents:0,grossCollectedPaise:0,refundPaise:0,netCollectionsPaise:0};
 const result=value.map(v=>{
  if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)||!integer(v[k])))throw Error('Invalid hourly fields');
  const r=v as HourRow;
  if(r.hour<0||r.hour>23||seen.has(r.hour)||r.bills<0||r.bills>1000||r.refundEvents<0||r.refundEvents>1000||r.bills+r.refundEvents===0||r.grossCollectedPaise<0||r.refundPaise<0||r.netCollectionsPaise!==r.grossCollectedPaise-r.refundPaise||(!r.bills&&r.grossCollectedPaise!==0)||(!r.refundEvents&&r.refundPaise!==0))throw Error('Invalid hourly totals');
  seen.add(r.hour);
  for(const k of Object.keys(sums) as (keyof typeof sums)[]){sums[k]+=r[k];if(!integer(sums[k]))throw Error('Unsafe hourly sum');}
  return {hour:r.hour,bills:r.bills,refundEvents:r.refundEvents,grossCollectedPaise:r.grossCollectedPaise,refundPaise:r.refundPaise,netCollectionsPaise:r.netCollectionsPaise};
 });
 if(Object.keys(sums).some(k=>sums[k as keyof typeof sums]!==totals[k as keyof typeof sums]))throw Error('Hourly totals do not reconcile with daily snapshot');
 return result.sort((a,b)=>a.hour-b.hour);
}
