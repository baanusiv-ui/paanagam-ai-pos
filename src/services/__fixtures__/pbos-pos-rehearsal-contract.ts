// Offline consumer proposal for POS PR #9. No fetch, persistence, UI or runtime import.
export const POS_REHEARSAL_CONTRACT = 'pos-candidate-snapshot-v1' as const;
const requiredBlockers=['PRODUCTION_SOURCE_COMPLETENESS_UNVERIFIED','FULL_VALUE_RECONCILIATION_UNVERIFIED','FIFO_FEFO_ORDER_UNVERIFIED','LIVE_EXPORT_ACCEPTANCE_PENDING'];
const units=['kg','g','l','ml','nos','pkt','box','tray','portion'];
const moves=['GRN_IN','PRODUCTION_CONSUME','PRODUCTION_OUTPUT','PACKING_CONSUME','POS_CONSUME','POS_REVERSAL','WASTAGE','ADJUSTMENT'];
type Row=Record<string,unknown>;
function obj(value:unknown,keys:string[]):Row {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid rehearsal object.');
  const row=value as Row;
  if(Object.keys(row).length!==keys.length||keys.some(k=>!Object.prototype.hasOwnProperty.call(row,k)))throw Error('Unexpected rehearsal fields.');
  return row;
}
function literal<T extends string|boolean>(value:unknown,wanted:T):T {
  if(value!==wanted)throw Error('Invalid rehearsal scope or status.');
  return wanted;
}
function integer(value:unknown,nonnegative=false):number {
  if(typeof value!=='number'||!Number.isSafeInteger(value)||(nonnegative&&value<0))throw Error('Invalid integer amount.');
  return value;
}
function quantity(value:unknown,nonnegative=false):number {
  if(typeof value!=='number'||!Number.isFinite(value)||!Number.isSafeInteger(Math.round(value*1e6))||Number(value.toFixed(6))!==value||(nonnegative&&value<0))throw Error('Invalid quantity.');
  return value;
}
function id(value:unknown):string {
  if(typeof value!=='string'||!value.length||value.length>200||value.includes('/'))throw Error('Invalid item identity.');
  return value;
}
function choice(value:unknown,allowed:string[]):string {
  if(typeof value!=='string'||!allowed.includes(value))throw Error('Unknown enum.');
  return value;
}
function rows<T>(value:unknown,max:number,parse:(x:unknown)=>T,key:(x:T)=>string):T[] {
  if(!Array.isArray(value)||value.length>max)throw Error('Invalid rehearsal row count.');
  const result=value.map(parse);
  if(new Set(result.map(key)).size!==result.length)throw Error('Duplicate rehearsal row.');
  return result;
}
export function parsePosRehearsalSnapshot(value:unknown,expectedDay:string) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(expectedDay)||!Number.isFinite(Date.parse(expectedDay))||new Date(expectedDay+'T00:00:00Z').toISOString().slice(0,10)!==expectedDay)throw Error('Invalid IST day.');
  const root=obj(value,['status','authoritative','productionExportAllowed','outletId','day','currency','monetaryUnit','timezone','sales','inventory','blockers']);
  literal(root.status,'candidate_snapshot_reconciled');literal(root.authoritative,false);literal(root.productionExportAllowed,false);
  literal(root.outletId,'valayapatty-namakkal');literal(root.day,expectedDay);literal(root.currency,'INR');literal(root.monetaryUnit,'integer_paise');literal(root.timezone,'Asia/Kolkata');
  if(!Array.isArray(root.blockers)||root.blockers.length!==requiredBlockers.length||requiredBlockers.some(k=>!(root.blockers as unknown[]).includes(k)))throw Error('Missing mandatory production blockers.');
  const s=obj(root.sales,['totals','productDemand','productDemandBasis']);
  literal(s.productDemandBasis,'gross_posted_units_before_refunds');
  const t=obj(s.totals,['bills','refundEvents','subtotalPaise','discountPaise','grossCollectedPaise','refundPaise','netCollectionsPaise','netTaxPaise','netRevenuePaise']);
  const totals={bills:integer(t.bills,true),refundEvents:integer(t.refundEvents,true),subtotalPaise:integer(t.subtotalPaise,true),discountPaise:integer(t.discountPaise,true),grossCollectedPaise:integer(t.grossCollectedPaise,true),refundPaise:integer(t.refundPaise,true),netCollectionsPaise:integer(t.netCollectionsPaise),netTaxPaise:integer(t.netTaxPaise),netRevenuePaise:integer(t.netRevenuePaise)};
  if(totals.discountPaise>totals.subtotalPaise||BigInt(totals.grossCollectedPaise)-BigInt(totals.refundPaise)!==BigInt(totals.netCollectionsPaise)||BigInt(totals.netCollectionsPaise)-BigInt(totals.netTaxPaise)!==BigInt(totals.netRevenuePaise))throw Error('Rehearsal totals do not conserve.');
  const productDemand=rows(s.productDemand,500000,v=>{const r=obj(v,['productId','grossUnitsSold']);const n=integer(r.grossUnitsSold,true);if(!n)throw Error('Invalid demand count.');return {productId:id(r.productId),grossUnitsSold:n};},r=>r.productId);
  if((totals.bills===0)!==(productDemand.length===0))throw Error('Inconsistent bill and demand coverage.');
  const i=obj(root.inventory,['coverage','snapshotKind','historicalBalanceVerified','rows','dailyMovements']);
  literal(i.coverage,'raw_ingredient_stock_only');literal(i.snapshotKind,'current_balances_with_eligibility_day');literal(i.historicalBalanceVerified,false);
  const inventory=rows(i.rows,500,v=>{const r=obj(v,['ingredientId','unit','eligibleQuantity']);return {ingredientId:id(r.ingredientId),unit:choice(r.unit,units),eligibleQuantity:quantity(r.eligibleQuantity,true)};},r=>r.ingredientId);
  const dailyMovements=rows(i.dailyMovements,5000,v=>{const r=obj(v,['kind','itemId','unit','movementType','quantityDelta']);const kind=choice(r.kind,['ingredient','finished_product']),unit=choice(r.unit,units),movementType=choice(r.movementType,moves),quantityDelta=quantity(r.quantityDelta);
    if(kind==='finished_product'&&(unit!=='nos'||!Number.isSafeInteger(quantityDelta)))throw Error('Invalid finished movement unit.');
    if((['GRN_IN','PRODUCTION_OUTPUT','POS_REVERSAL'].includes(movementType)&&quantityDelta<=0)||(['PRODUCTION_CONSUME','PACKING_CONSUME','POS_CONSUME','WASTAGE'].includes(movementType)&&quantityDelta>=0))throw Error('Invalid movement direction.');
    return {kind,itemId:id(r.itemId),unit,movementType,quantityDelta};
  },r=>JSON.stringify([r.kind,r.itemId,r.unit,r.movementType]));
  return {contract:POS_REHEARSAL_CONTRACT,day:expectedDay,outletId:'valayapatty-namakkal' as const,mode:'synthetic_rehearsal_only' as const,authoritative:false as const,recordsImported:false as const,productionExportAllowed:false as const,totals,productDemand,inventory,dailyMovements,blockers:[...requiredBlockers]};
}
