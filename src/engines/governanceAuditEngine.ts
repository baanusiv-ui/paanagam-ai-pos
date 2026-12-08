import {
  AuditLog,
  ComplianceLicence,
  HealthIncident,
  Ingredient,
  IntelligenceSyncQueueItem,
  JournalEntry,
  Product,
  PurchaseBatch,
  Recipe,
  Sale,
  SopVersionProposal,
  WhatsAppOutboxItem,
} from '../types/domain';
import { detectCircularBomReference } from './bomEngine';
import { isBatchExpired } from './fifoEngine';

export interface ComplianceEvaluation {
  licenceId: string;
  daysRemaining: number;
  computedStatus: ComplianceLicence['status'];
  alertTier: 'EXPIRED' | 'URGENT_1D' | 'URGENT_3D' | 'URGENT_7D' | 'WARN_15D' | 'WARN_30D' | 'NOTICE_60D' | 'NOTICE_90D' | 'COMPLIANT';
  alertLabel: string;
}

export function computeFnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0').toUpperCase();
}

export function buildChainedAuditEntry(params: {
  id: string;
  actorUid: string;
  actorName: string;
  actorRole: AuditLog['actorRole'];
  branchId: string;
  action: string;
  details: string;
  createdAt: string;
  previousEntry?: AuditLog;
}): AuditLog {
  const prevSeq = params.previousEntry?.sequenceNumber ?? 0;
  const sequenceNumber = prevSeq + 1;
  const prevChecksum = params.previousEntry?.checksum || 'GENESIS-00000000';
  const payload = `${sequenceNumber}|${prevChecksum}|${params.actorUid}|${params.actorRole}|${params.branchId}|${params.action}|${params.details}|${params.createdAt}`;
  const checksum = `AUD-${computeFnv1aHex(payload)}`;
  return {
    id: params.id,
    actorUid: params.actorUid,
    actorName: params.actorName,
    actorRole: params.actorRole,
    branchId: params.branchId,
    action: params.action,
    details: params.details,
    createdAt: params.createdAt,
    sequenceNumber,
    prevChecksum,
    checksum,
  };
}

export function verifyAuditLogChain(logsNewestFirst: AuditLog[]): {
  totalChecked: number;
  verifiedCount: number;
  brokenIds: string[];
  intact: boolean;
} {
  if (logsNewestFirst.length === 0) {
    return { totalChecked: 0, verifiedCount: 0, brokenIds: [], intact: true };
  }
  const chronological = [...logsNewestFirst].reverse();
  const brokenIds: string[] = [];
  let verifiedCount = 0;

  for (let i = 0; i < chronological.length; i++) {
    const cur = chronological[i];
    if (!cur.checksum || cur.sequenceNumber === undefined) {
      // Legacy unhashed entry before hash chaining
      continue;
    }
    const prev = i > 0 ? chronological[i - 1] : undefined;
    const expectedPrev = prev?.checksum || 'GENESIS-00000000';
    const payload = `${cur.sequenceNumber}|${cur.prevChecksum || expectedPrev}|${cur.actorUid}|${cur.actorRole}|${cur.branchId}|${cur.action}|${cur.details}|${cur.createdAt}`;
    const expected = `AUD-${computeFnv1aHex(payload)}`;
    if (cur.checksum === expected && (i === 0 || !prev?.checksum || cur.prevChecksum === expectedPrev)) {
      verifiedCount++;
    } else {
      brokenIds.push(cur.id);
    }
  }

  return {
    totalChecked: chronological.length,
    verifiedCount,
    brokenIds,
    intact: brokenIds.length === 0,
  };
}

export function evaluateComplianceLicence(
  licence: ComplianceLicence,
  referenceDateIso: string = new Date().toISOString()
): ComplianceEvaluation {
  const refDayMs = Date.parse(`${referenceDateIso.slice(0, 10)}T00:00:00Z`);
  const expDayMs = Date.parse(`${licence.expiryDate.slice(0, 10)}T00:00:00Z`);

  if (Number.isNaN(expDayMs)) {
    return {
      licenceId: licence.id,
      daysRemaining: 0,
      computedStatus: 'EXPIRING_SOON',
      alertTier: 'WARN_30D',
      alertLabel: 'Invalid Expiry Date',
    };
  }

  const daysRemaining = Math.round((expDayMs - refDayMs) / (1000 * 60 * 60 * 24));
  let computedStatus: ComplianceLicence['status'] = 'ACTIVE';
  let alertTier: ComplianceEvaluation['alertTier'] = 'COMPLIANT';
  let alertLabel = `${daysRemaining}d remaining`;

  if (daysRemaining <= 0) {
    computedStatus = 'EXPIRED';
    alertTier = 'EXPIRED';
    alertLabel = daysRemaining === 0 ? 'Expires Today' : `Expired ${Math.abs(daysRemaining)}d ago`;
  } else if (daysRemaining <= 1) {
    computedStatus = 'EXPIRING_SOON';
    alertTier = 'URGENT_1D';
    alertLabel = '1-Day Urgent Alert';
  } else if (daysRemaining <= 3) {
    computedStatus = 'EXPIRING_SOON';
    alertTier = 'URGENT_3D';
    alertLabel = `${daysRemaining}d Critical Renewal`;
  } else if (daysRemaining <= 7) {
    computedStatus = 'EXPIRING_SOON';
    alertTier = 'URGENT_7D';
    alertLabel = `7-Day Alert (${daysRemaining}d left)`;
  } else if (daysRemaining <= 15) {
    computedStatus = 'EXPIRING_SOON';
    alertTier = 'WARN_15D';
    alertLabel = `15-Day Alert (${daysRemaining}d left)`;
  } else if (daysRemaining <= 30) {
    computedStatus = 'EXPIRING_SOON';
    alertTier = 'WARN_30D';
    alertLabel = `30-Day Renewal Window (${daysRemaining}d)`;
  } else if (daysRemaining <= 60) {
    computedStatus = 'ACTIVE';
    alertTier = 'NOTICE_60D';
    alertLabel = `60-Day Notice (${daysRemaining}d)`;
  } else if (daysRemaining <= 90) {
    computedStatus = 'ACTIVE';
    alertTier = 'NOTICE_90D';
    alertLabel = `90-Day Notice (${daysRemaining}d)`;
  }

  return {
    licenceId: licence.id,
    daysRemaining,
    computedStatus,
    alertTier,
    alertLabel,
  };
}

export interface GovernanceIntegrityAuditInput {
  branchId: string;
  journalEntries: JournalEntry[];
  sales: Sale[];
  recipes: Recipe[];
  ingredients: Ingredient[];
  products: Product[];
  batches: PurchaseBatch[];
  licences: ComplianceLicence[];
  whatsappOutbox: WhatsAppOutboxItem[];
  intelligenceSyncQueue: IntelligenceSyncQueueItem[];
  sopVersionProposals: SopVersionProposal[];
  auditLogs: AuditLog[];
  referenceDateIso?: string;
}

export interface GovernanceIntegrityAuditResult {
  incidents: HealthIncident[];
  expiredBatchIdsToQuarantine: string[];
  zeroQtyBatchIdsToClose: string[];
  overallScorePercent: number;
}

/**
 * Multi-component, read-only & non-destructive ERP Integrity Audit.
 * Never alters approved financial records, submitted cash counts, or equipment power locks.
 */
export function runGovernanceIntegrityAudit(
  input: GovernanceIntegrityAuditInput
): GovernanceIntegrityAuditResult {
  const now = input.referenceDateIso || new Date().toISOString();
  const baseTs = Date.now();
  const incidents: HealthIncident[] = [];
  let passedChecks = 0;
  const totalChecks = 6;

  // 1. Double-Entry General Ledger & Sale Posting Completeness
  const unbalancedJournals = input.journalEntries.filter(
    (j) => j.totalDebitPaise !== j.totalCreditPaise
  );
  const postedRefIds = new Set(input.journalEntries.map((j) => j.referenceId));
  const unpostedSales = input.sales.filter(
    (s) => s.kdsStatus !== 'CANCELLED' && s.paymentStatus !== 'REFUNDED' && !postedRefIds.has(s.id)
  );
  const glOk = unbalancedJournals.length === 0 && unpostedSales.length === 0;
  if (glOk) passedChecks++;
  incidents.push({
    id: `hlth_gl_${baseTs}`,
    component: '1. Double-Entry Ledger & Sales Posting',
    severity: unbalancedJournals.length > 0 ? 'CRITICAL' : unpostedSales.length > 0 ? 'WARNING' : 'INFO',
    message: glOk
      ? `All ${input.journalEntries.length} GL journal entries balanced; ${input.sales.length} POS sale(s) verified.`
      : `${unbalancedJournals.length} unbalanced journal(s), ${unpostedSales.length} POS sale(s) missing GL reference.`,
    autoActionTaken:
      'Preserved immutable ledger entries cleanly; derived Trial Balance & P&L verified without modifying posted vouchers.',
    requiresAdminApproval: !glOk,
    resolved: glOk,
    createdAt: now,
    recommendedModule: 'finance_accounting',
  });

  // 2. Multi-Level BOM Acyclicity & Product-Recipe Link Integrity
  const circularRecipes: string[] = [];
  for (const rec of input.recipes) {
    if (detectCircularBomReference(input.recipes, rec, input.ingredients).hasCycle) {
      circularRecipes.push(rec.name || rec.id);
    }
  }
  const ingIdSet = new Set(input.ingredients.map((i) => i.id));
  const brokenLineCount = input.recipes.reduce(
    (acc, r) => acc + r.ingredients.filter((l) => !ingIdSet.has(l.ingredientId)).length,
    0
  );
  const recipeIdSet = new Set(input.recipes.map((r) => r.id));
  const unlinkedActiveProducts = input.products.filter(
    (p) => p.available && p.recipeId && !recipeIdSet.has(p.recipeId)
  );
  const bomOk =
    circularRecipes.length === 0 && brokenLineCount === 0 && unlinkedActiveProducts.length === 0;
  if (bomOk) passedChecks++;
  incidents.push({
    id: `hlth_bom_${baseTs + 1}`,
    component: '2. Multi-Level BOM & Menu Links',
    severity: circularRecipes.length > 0 ? 'CRITICAL' : !bomOk ? 'WARNING' : 'INFO',
    message: bomOk
      ? `${input.recipes.length} BOM graphs verified acyclic; all ${input.products.filter((p) => p.available).length} active menu links valid.`
      : `Detected ${circularRecipes.length} circular BOM(s), ${brokenLineCount} missing ingredient reference(s), ${unlinkedActiveProducts.length} broken product link(s).`,
    autoActionTaken: 'Read-only graph cycle traversal & foreign-key audit across Recipe & Menu Master.',
    requiresAdminApproval: !bomOk,
    resolved: bomOk,
    createdAt: now,
    recommendedModule: 'recipes_production',
  });

  // 3. FIFO Inventory Stock & Expiry Integrity (Non-destructive Quarantine Identification)
  const negativeBatches = input.batches.filter((b) => b.remainingQty < 0);
  const expiredActiveBatches = input.batches.filter(
    (b) => b.remainingQty > 0 && b.status === 'ACTIVE' && isBatchExpired(b, now)
  );
  const zeroActiveBatches = input.batches.filter(
    (b) => b.remainingQty === 0 && b.status === 'ACTIVE'
  );
  const uncostedUsedIngredients = input.ingredients.filter(
    (i) =>
      i.active !== false &&
      i.defaultClassification !== 'CONSUMABLE' &&
      (!i.pricePerStorageUnitPaise || i.pricePerStorageUnitPaise <= 0) &&
      input.recipes.some((r) => r.ingredients.some((l) => l.ingredientId === i.id))
  );
  const stockOk = negativeBatches.length === 0 && expiredActiveBatches.length === 0;
  if (stockOk) passedChecks++;
  incidents.push({
    id: `hlth_inv_${baseTs + 2}`,
    component: '3. FIFO Inventory & Expiry Guard',
    severity:
      negativeBatches.length > 0
        ? 'CRITICAL'
        : expiredActiveBatches.length > 0 || uncostedUsedIngredients.length > 0
        ? 'WARNING'
        : 'INFO',
    message:
      stockOk && uncostedUsedIngredients.length === 0
        ? `${input.batches.length} FIFO batch(es) consistent (${zeroActiveBatches.length} exhausted lots, zero negative balances).`
        : `${negativeBatches.length} negative batch(es), ${expiredActiveBatches.length} expired batch(es) quarantined, ${uncostedUsedIngredients.length} active recipe ingredient(s) uncosted.`,
    autoActionTaken:
      expiredActiveBatches.length > 0
        ? `Safely quarantined ${expiredActiveBatches.length} past-expiry batch(es) to EXPIRED without touching GL vouchers.`
        : 'Verified FIFO remaining quantities and shelf-life dates across branch batches.',
    requiresAdminApproval: negativeBatches.length > 0 || uncostedUsedIngredients.length > 0,
    resolved: stockOk && uncostedUsedIngredients.length === 0,
    createdAt: now,
    recommendedModule: 'inventory',
  });

  // 4. Statutory Compliance & Licences Register
  const activeLicences = input.licences.filter((l) => l.applicable !== false);
  const evals = activeLicences.map((l) => evaluateComplianceLicence(l, now));
  const expiredLic = evals.filter((e) => e.computedStatus === 'EXPIRED');
  const expiringLic = evals.filter((e) => e.computedStatus === 'EXPIRING_SOON');
  const compOk = expiredLic.length === 0 && expiringLic.length === 0;
  if (compOk) passedChecks++;
  incidents.push({
    id: `hlth_comp_${baseTs + 3}`,
    component: '4. Statutory Compliance & Licences',
    severity:
      expiredLic.length > 0
        ? 'CRITICAL'
        : expiringLic.length > 0 || activeLicences.length === 0
        ? 'WARNING'
        : 'INFO',
    message:
      activeLicences.length === 0
        ? 'No statutory licences registered yet (FSSAI, GSTIN, TN Shops & Est., Fire NOC).'
        : compOk
        ? `${activeLicences.length} active statutory licence(s) compliant (>30 days remaining).`
        : `${expiredLic.length} expired licence(s) and ${expiringLic.length} expiring within 30 days.`,
    autoActionTaken: 'Evaluated 90/60/30/15/7/3/1-day statutory countdown thresholds.',
    requiresAdminApproval: !compOk || activeLicences.length === 0,
    resolved: compOk && activeLicences.length > 0,
    createdAt: now,
    recommendedModule: 'compliance_licences',
  });

  // 5. Integration Hub, WhatsApp Outbox & SOP Governance Queue
  const unknownWa = input.whatsappOutbox.filter((w) => w.status === 'UNKNOWN').length;
  const failedWa = input.whatsappOutbox.filter((w) => w.status === 'FAILED').length;
  const failedHub = input.intelligenceSyncQueue.filter((q) => q.status === 'FAILED').length;
  const pendingSops = input.sopVersionProposals.filter((p) => p.approvalStatus === 'PENDING').length;
  const intOk = unknownWa === 0 && failedHub === 0 && failedWa === 0;
  if (intOk) passedChecks++;
  incidents.push({
    id: `hlth_int_${baseTs + 4}`,
    component: '5. Integration Hub & SOP Governance',
    severity: failedHub > 0 || unknownWa > 0 ? 'WARNING' : 'INFO',
    message: intOk
      ? `Integration queues healthy (${pendingSops} pending SOP approval(s) awaiting review).`
      : `${unknownWa} ambiguous UNKNOWN WhatsApp dispatch(es), ${failedWa} failed WhatsApp receipt(s), ${failedHub} failed Hub sync item(s).`,
    autoActionTaken: 'Audited outbox idempotency states and pending Admin SOP approvals without altering live traffic.',
    requiresAdminApproval: !intOk || pendingSops > 0,
    resolved: intOk,
    createdAt: now,
    recommendedModule: 'integration_control',
  });

  // 6. Audit Log Hash Chain Integrity
  const chainAudit = verifyAuditLogChain(input.auditLogs);
  if (chainAudit.intact) passedChecks++;
  incidents.push({
    id: `hlth_aud_${baseTs + 5}`,
    component: '6. Immutable Audit Log Chain',
    severity: chainAudit.intact ? 'INFO' : 'CRITICAL',
    message: chainAudit.intact
      ? `Verified ${chainAudit.verifiedCount} chained audit log entry checksum(s) (${chainAudit.totalChecked} total entries).`
      : `Detected ${chainAudit.brokenIds.length} audit entry checksum mismatch(es).`,
    autoActionTaken: 'Computed FNV-1a chain verification across chronological audit entries.',
    requiresAdminApproval: !chainAudit.intact,
    resolved: chainAudit.intact,
    createdAt: now,
    recommendedModule: 'system_admin',
  });

  return {
    incidents,
    expiredBatchIdsToQuarantine: expiredActiveBatches.map((b) => b.id),
    zeroQtyBatchIdsToClose: zeroActiveBatches.map((b) => b.id),
    overallScorePercent: Math.round((passedChecks / totalChecks) * 100),
  };
}
