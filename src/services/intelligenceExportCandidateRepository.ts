import type { Firestore, QuerySnapshot } from 'firebase-admin/firestore';
import type { Ingredient, JournalEntry, PurchaseBatch, Sale, StockMovement, ProductionBatch } from '../types/domain';
import type { LedgerRefund } from '../engines/sharedLedgerReport';
import type { InventoryBaselineManifest } from './posInventoryBaseline';
import { projectInventoryCandidate, projectSalesCandidate } from './intelligenceExportProjection';
import { compareExportFinancialValues } from './intelligenceExportValueReconciliation';
import { compareRawStockMovements } from './intelligenceExportStockMovement';
import { compareFinishedStock } from './intelligenceExportFinishedCoverage';
import type { ValuedFinishedLot } from '../engines/sharedFinishedStock';
import { partitionStockMovements, summarizeExportReadiness } from './intelligenceExportReadiness';
import { assessAllocationOrder } from './intelligenceExportAllocationOrder';
import { sharedRehearsalEnabled } from './sharedRehearsalGate';
import { buildReconciledExportSnapshot } from './intelligenceExportSnapshot';

const branchId='branch_valayapatty';
function bounded<T>(snapshot: QuerySnapshot, limit: number): T[] {
  if(snapshot.size>limit) throw Error('Candidate source exceeds reconciliation capacity; no partial export.');
  return snapshot.docs.map(d=>({...d.data(),id:d.id} as T));
}

// Internal rehearsal-only reader. No public or production route is registered.
// This does not grant new Firebase permissions or promote the shared ledger.
export class IntelligenceExportCandidateRepository {
  constructor(private readonly db: Firestore) {}
  private assertScope(requestedBranch: string, day:string) {
    if(!sharedRehearsalEnabled(process.env)) throw Error('Candidate snapshot requires an enabled emulator rehearsal.');
    if(requestedBranch!==branchId) throw Error('Foreign export outlet.');
    if(!/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day+'T00:00:00Z').toISOString().slice(0,10)!==day) throw Error('Invalid IST business date.');
  }
  async coverage(requestedBranch:string,day:string) {
    this.assertScope(requestedBranch,day);
    const root=this.db.collection('posInventory').doc(branchId);
    return this.db.runTransaction(async tx=>{
      type Identity={id:string;branchId:string;[key:string]:unknown};
      const sales={legacy:bounded<Identity>(await tx.get(this.db.collection('sales').where('branchId','==',branchId).limit(1001)),1000),shared:bounded<Identity>(await tx.get(root.collection('sales').limit(1001)),1000)};
      const refunds={legacy:bounded<Identity>(await tx.get(this.db.collection('returnRefunds').where('branchId','==',branchId).limit(1001)),1000),shared:bounded<Identity>(await tx.get(root.collection('refundRecords').limit(1001)),1000)};
      const journals={legacy:bounded<Identity>(await tx.get(this.db.collection('journalEntries').where('branchId','==',branchId).limit(5001)),5000),shared:bounded<Identity>(await tx.get(root.collection('journals').limit(5001)),5000)};
      return compareExportFinancialValues(branchId,{sales,refunds,journals});
    },{readOnly:true});
  }
  async sales(requestedBranch:string,day:string) {
    this.assertScope(requestedBranch,day);
    const root=this.db.collection('posInventory').doc(branchId);
    return this.db.runTransaction(async tx=>{
      const sales=bounded<Sale>(await tx.get(root.collection('sales').limit(1001)),1000);
      const refunds=bounded<LedgerRefund>(await tx.get(root.collection('refundRecords').limit(1001)),1000);
      const journals=bounded<JournalEntry>(await tx.get(root.collection('journals').limit(5001)),5000);
      return projectSalesCandidate({branchId,day,sales,refunds,journals});
    },{readOnly:true});
  }
  async inventoryMovementCoverage(requestedBranch:string,day:string) {
    this.assertScope(requestedBranch,day);
    const root=this.db.collection('posInventory').doc(branchId);
    return this.db.runTransaction(async tx=>{
      const manifest=(await tx.get(root)).data() as InventoryBaselineManifest|undefined;
      const ingredients=bounded<Ingredient>(await tx.get(this.db.collection('ingredients').limit(501)),500);
      const lots=bounded<PurchaseBatch>(await tx.get(root.collection('lots').limit(1001)),1000);
      const movements=bounded<StockMovement>(await tx.get(root.collection('movements').limit(5001)),5000);
      return compareRawStockMovements({branchId,day,manifest,ingredients,lots,movements});
    },{readOnly:true});
  }
  async finishedStockCoverage(requestedBranch:string,day:string) {
    this.assertScope(requestedBranch,day);
    const root=this.db.collection('posInventory').doc(branchId);
    return this.db.runTransaction(async tx=>{
      const manifest=(await tx.get(root)).data() as InventoryBaselineManifest|undefined;
      const lots=bounded<ValuedFinishedLot>(await tx.get(root.collection('finishedGoods').limit(501)),500);
      const production=bounded<ProductionBatch>(await tx.get(this.db.collection('productionBatches').where('branchId','==',branchId).limit(501)),500);
      const journals=bounded<JournalEntry>(await tx.get(root.collection('journals').limit(5001)),5000);
      const movements=bounded<StockMovement>(await tx.get(root.collection('movements').limit(5001)),5000);
      return compareFinishedStock({branchId,day,manifest,lots,production,journals,movements});
    },{readOnly:true});
  }
  private async reconciliationSnapshot(requestedBranch:string,day:string) {
    this.assertScope(requestedBranch,day);
    const root=this.db.collection('posInventory').doc(branchId);
    return this.db.runTransaction(async tx=>{
      type Identity={id:string;branchId:string;[key:string]:unknown};
      const legacySales=bounded<Identity>(await tx.get(this.db.collection('sales').where('branchId','==',branchId).limit(1001)),1000);
      const legacyRefunds=bounded<Identity>(await tx.get(this.db.collection('returnRefunds').where('branchId','==',branchId).limit(1001)),1000);
      const legacyJournals=bounded<Identity>(await tx.get(this.db.collection('journalEntries').where('branchId','==',branchId).limit(5001)),5000);
      const sharedSales=bounded<Identity>(await tx.get(root.collection('sales').limit(1001)),1000);
      const sharedRefunds=bounded<Identity>(await tx.get(root.collection('refundRecords').limit(1001)),1000);
      const journalRows=bounded<Identity>(await tx.get(root.collection('journals').limit(5001)),5000);
      const manifest=(await tx.get(root)).data() as InventoryBaselineManifest|undefined;
      const ingredients=bounded<Ingredient>(await tx.get(this.db.collection('ingredients').limit(501)),500);
      const rawLots=bounded<PurchaseBatch>(await tx.get(root.collection('lots').limit(1001)),1000);
      const finishedLots=bounded<ValuedFinishedLot>(await tx.get(root.collection('finishedGoods').limit(501)),500);
      const production=bounded<ProductionBatch>(await tx.get(this.db.collection('productionBatches').where('branchId','==',branchId).limit(501)),500);
      const movements=bounded<StockMovement>(await tx.get(root.collection('movements').limit(5001)),5000);
      const parts=partitionStockMovements(rawLots,finishedLots,movements);
      const financial=compareExportFinancialValues(branchId,{sales:{legacy:legacySales,shared:sharedSales},refunds:{legacy:legacyRefunds,shared:sharedRefunds},journals:{legacy:legacyJournals,shared:journalRows}});
      const raw=compareRawStockMovements({branchId,day,manifest,ingredients,lots:rawLots,movements:parts.raw});
      const finished=compareFinishedStock({branchId,day,manifest,lots:finishedLots,production,journals:journalRows as unknown as JournalEntry[],movements:parts.finished});
      const allocation=assessAllocationOrder({rawLots,finishedLots,rawMovements:parts.raw,finishedMovements:parts.finished});
      const readiness=summarizeExportReadiness({day,financial,raw,finished,allocation,unclassifiedMovementCount:parts.unclassifiedCount});
      return {branchId,day,readiness,manifest,ingredients,rawLots,finishedLots,movements,
        sales:sharedSales as unknown as Sale[],refunds:sharedRefunds as unknown as LedgerRefund[],journals:journalRows as unknown as JournalEntry[]};
    },{readOnly:true});
  }
  async readiness(requestedBranch:string,day:string) {
    return (await this.reconciliationSnapshot(requestedBranch,day)).readiness;
  }
  // Internal only: all inputs are from one consistent read-only transaction.
  // No HTTP route is enabled and the existing emulator guard is retained.
  async rehearseExport(requestedBranch:string,day:string) {
    return buildReconciledExportSnapshot(await this.reconciliationSnapshot(requestedBranch,day));
  }
  async inventory(requestedBranch:string,day:string) {
    this.assertScope(requestedBranch,day);
    const root=this.db.collection('posInventory').doc(branchId);
    return this.db.runTransaction(async tx=>{
      const manifest=(await tx.get(root)).data() as InventoryBaselineManifest|undefined;
      const ingredients=bounded<Ingredient>(await tx.get(this.db.collection('ingredients').limit(501)),500);
      const lots=bounded<PurchaseBatch>(await tx.get(root.collection('lots').limit(1001)),1000);
      return projectInventoryCandidate({branchId,day,manifest,ingredients,lots});
    },{readOnly:true});
  }
}
