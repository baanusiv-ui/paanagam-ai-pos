import type { Ingredient, JournalEntry, PurchaseBatch, Sale } from '../types/domain';
import { dailySharedReport, type LedgerRefund } from '../engines/sharedLedgerReport';
import { assertInventoryBaseline, type InventoryBaselineManifest } from './posInventoryBaseline';
import { isBatchEligibleForConsumption } from '../engines/fifoEngine';
import { normalizeUnit } from '../engines/unitConversionEngine';

const branchId = 'branch_valayapatty';
const outletId = 'valayapatty-namakkal';
const validDay = (day: string) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day) && Number.isFinite(Date.parse(day)) && new Date(day+'T00:00:00Z').toISOString().slice(0,10) === day;
const scope = (branch: string, day: string) => {
  if (branch !== branchId || !validDay(day)) throw Error('Invalid export outlet or IST business day.');
};

// These are offline candidate projections, not evidence of production coverage.
// No runtime source is authorized by this module. Do not publish them as authoritative.
export function projectSalesCandidate(input: { branchId:string; day:string; sales:Sale[]; refunds:LedgerRefund[]; journals:JournalEntry[] }) {
  scope(input.branchId,input.day);
  if(input.sales.length>1000 || input.refunds.length>1000 || input.journals.length>5000) throw Error('Complete ledger reconciliation exceeds candidate capacity.');
  if(input.journals.some(j=>j.branchId!==branchId)) throw Error('Foreign journal scope.');
  const r=dailySharedReport(branchId,input.day,input.sales,input.refunds,input.journals);
  const totals={bills:r.bills,refundEvents:r.refundEvents,subtotalPaise:r.subtotalPaise,discountPaise:r.discountPaise,grossCollectedPaise:r.grossCollectedPaise,refundPaise:r.refundPaise,netCollectionsPaise:r.netCollectionsPaise,netTaxPaise:r.netTaxPaise,netRevenuePaise:r.netRevenuePaise};
  if(!Object.values(totals).every(Number.isSafeInteger)) throw Error('Unsafe aggregate integer.');
  return {outletId,day:input.day,currency:'INR',monetaryUnit:'integer_paise',timezone:'Asia/Kolkata',authoritative:false as const,status:'candidate_reconciled' as const,totals};
}

// Raw ingredient stock only; never infer finished goods or sellable menu availability.
export function projectInventoryCandidate(input:{branchId:string;day:string;manifest:InventoryBaselineManifest|undefined;ingredients:Ingredient[];lots:PurchaseBatch[]}) {
  scope(input.branchId,input.day);
  assertInventoryBaseline(input.manifest,branchId,input.ingredients,input.lots);
  const eligible = input.lots.filter(l=>isBatchEligibleForConsumption(l,branchId,input.day));
  const rows=input.ingredients.filter(i=>i.active!==false).map(i=>{
    const micros=eligible.filter(l=>l.ingredientId===i.id).reduce((n,l)=>n+Math.round(l.remainingQty*1e6),0);
    if(!Number.isSafeInteger(micros)||micros<0) throw Error('Unsafe inventory quantity.');
    return {ingredientId:i.id,unit:normalizeUnit(i.storageUnit||i.unit),eligibleQuantity:micros/1e6};
  });
  return {outletId,day:input.day,authoritative:false as const,status:'candidate_reconciled' as const,coverage:'raw_ingredient_stock_only' as const,rows};
}
