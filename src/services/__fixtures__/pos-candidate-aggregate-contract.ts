// Candidate-only contract matching POS intelligenceExportProjection.
// This validator is not an importer or proof of a production ledger.
type Obj=Record<string,unknown>;
const outlet='valayapatty-namakkal';
const units=new Set(['kg','g','l','ml','nos','pkt','box','tray','portion']);
function object(v:unknown):Obj {
 if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid aggregate object.');
 return v as Obj;
}
function exact(v:Obj,keys:string[]){
 if(Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw Error('Unexpected aggregate fields.');
}
function day(v:unknown):v is string{
 return typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v+'T00:00:00Z').toISOString().slice(0,10)===v;
}
function common(v:Obj,expectedDay:string){
 if(!day(expectedDay)||v.day!==expectedDay||v.outletId!==outlet||v.authoritative!==false||v.status!=='candidate_reconciled')throw Error('Unexpected candidate scope or authority.');
}
function integer(v:unknown,nonnegative=false):number{
 if(typeof v!=='number'||!Number.isSafeInteger(v)||(nonnegative&&v<0))throw Error('Invalid aggregate integer.');
 return v;
}
const saleKeys=['bills','refundEvents','subtotalPaise','discountPaise','grossCollectedPaise','refundPaise','netCollectionsPaise','netTaxPaise','netRevenuePaise'] as const;
export function validatePosSalesCandidate(payload:unknown,expectedDay:string){
 const v=object(payload);
 exact(v,['outletId','day','currency','monetaryUnit','timezone','authoritative','status','totals']);
 common(v,expectedDay);
 if(v.currency!=='INR'||v.monetaryUnit!=='integer_paise'||v.timezone!=='Asia/Kolkata')throw Error('Unexpected candidate monetary contract.');
 const t=object(v.totals);exact(t,[...saleKeys]);
 const totals=Object.fromEntries(saleKeys.map((k,i)=>[k,integer(t[k],i<6)])) as Record<typeof saleKeys[number],number>;
 const {bills,refundEvents,subtotalPaise,discountPaise,grossCollectedPaise,refundPaise,netCollectionsPaise,netTaxPaise,netRevenuePaise}=totals;
 if(bills>1000||refundEvents>1000||discountPaise>subtotalPaise||grossCollectedPaise<subtotalPaise-discountPaise||(bills===0&&(subtotalPaise!==0||discountPaise!==0||grossCollectedPaise!==0))||(refundEvents===0&&refundPaise!==0)||BigInt(grossCollectedPaise)-BigInt(refundPaise)!==BigInt(netCollectionsPaise)||BigInt(netRevenuePaise)+BigInt(netTaxPaise)!==BigInt(netCollectionsPaise))throw Error('Unreconciled candidate sales aggregate.');
 return {outletId:outlet,day:expectedDay,currency:'INR' as const,monetaryUnit:'integer_paise' as const,timezone:'Asia/Kolkata' as const,status:'candidate_reconciled' as const,authoritative:false as const,totals};
}
export function validatePosInventoryCandidate(payload:unknown,expectedDay:string){
 const v=object(payload);
 exact(v,['outletId','day','authoritative','status','coverage','snapshotKind','historicalBalanceVerified','movementReconciliationVerified','rows']);
 common(v,expectedDay);
 if(v.coverage!=='raw_ingredient_stock_only'||v.snapshotKind!=='current_balances_with_eligibility_day'||v.historicalBalanceVerified!==false||v.movementReconciliationVerified!==false||!Array.isArray(v.rows)||v.rows.length>500)throw Error('Unexpected inventory coverage.');
 const seen=new Set<string>();
 const rows=v.rows.map(value=>{
  const r=object(value);exact(r,['ingredientId','unit','eligibleQuantity']);
  const {ingredientId,unit,eligibleQuantity}=r;
  if(typeof ingredientId!=='string'||!ingredientId||ingredientId.length>200||ingredientId.includes('/')||seen.has(ingredientId)||typeof unit!=='string'||!units.has(unit)||typeof eligibleQuantity!=='number'||!Number.isFinite(eligibleQuantity)||eligibleQuantity<0||!Number.isSafeInteger(Math.round(eligibleQuantity*1e6))||Number(eligibleQuantity.toFixed(6))!==eligibleQuantity)throw Error('Invalid inventory candidate row.');
  seen.add(ingredientId);
  return {ingredientId,unit,eligibleQuantity};
 });
 return {outletId:outlet,day:expectedDay,status:'candidate_reconciled' as const,authoritative:false as const,coverage:'raw_ingredient_stock_only' as const,snapshotKind:'current_balances_with_eligibility_day' as const,historicalBalanceVerified:false as const,movementReconciliationVerified:false as const,rows};
}
