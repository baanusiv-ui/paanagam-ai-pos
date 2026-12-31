import { createHash, createHmac } from 'node:crypto';
import { createBalancedJournalEntry, DEFAULT_CHART_OF_ACCOUNTS } from '../engines/accountingEngine';
import { validateSupplier } from '../engines/procurementEngine';
import { assertInventoryBaseline, reconcileInventoryBaseline } from './posInventoryBaseline';
import { separateCashierRecord, type createOpeningStore } from './posSqlCheckoutStore';
import { ingredientKey as alias } from '../engines/ownerIngredients';
import { istDateKey } from '../utils/navigation';

const hash = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
const norm = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '');
const units = new Map([
  ['g', 'g'],
  ['gram', 'g'],
  ['grams', 'g'],
  ['kg', 'kg'],
  ['kilograms', 'kg'],
  ['kilogram', 'kg'],
  ['l', 'l'],
  ['litre', 'l'],
  ['litres', 'l'],
  ['ml', 'ml'],
  ['millilitre', 'ml'],
  ['millilitres', 'ml'],
  ['nos', 'nos'],
  ['pcs', 'nos'],
  ['piece', 'nos'],
  ['pieces', 'nos'],
]);
const unit = (s: string) => units.get(s.toLowerCase());
const base = (s: string) => (s === 'kg' ? 'g' : ['l','can20'].includes(s) ? 'ml' : s);
const scale = (s: string) => (s === 'can20' ? 20000 : ['kg', 'l'].includes(s) ? 1000 : 1);
const accounts = new Map([
  ['CASH', '1010'],
  ['BANK', '1030'],
  ['UPI', '1030'],
  ['CREDIT', '2200'],
]);
const validDay = (d: string) =>
  /^20\d\d-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
function check(ok: unknown, msg: string): asserts ok {
  if (!ok) throw new ImportError(msg);
}
export class ImportError extends Error {}
type Draft = { ingredients: string[][]; purchases: string[][] };
export function planImport(
  draft: Draft,
  master: any[],
  vendors: any[],
  prior: any[],
  branchId: string,
  uid: string,
  now: string,
) {
  check(!(draft.ingredients.length && draft.purchases.length),
    'Register ingredients first, then record purchases separately.');
  const added: any[] = [],
    suppliers: any[] = [],
    review: string[] = [],
    seen = new Set<string>();
  const groups = new Map<string, any>();
  const day = istDateKey(now);
  function rows(list: string[][], length: number) {
    check(
      Array.isArray(list) &&
        list.length <= 500 &&
        list.every(
          (r) =>
            Array.isArray(r) &&
            r.length === length &&
            r.every((s) => typeof s === 'string' && s.length <= 500),
        ),
      'Invalid worksheet rows',
    );
    return list.map((r) => r.map((s) => s.trim()));
  }
  function match(id: string, name: string, label: string) {
    const matches = [...master, ...added].filter((m) => alias(m.name) === alias(name) || m.id === id);
    const m = matches[0];
    check(
      alias(name) &&
        name.length <= 120 &&
        matches.length <= 1 &&
        (!m || ((!id || m.id === id) && alias(m.name) === alias(name) && m.active !== false)),
      label + ' · check ingredient ID and name',
    );
    return m;
  }
  for (const [i, [id, name, u, status]] of rows(draft.ingredients, 6).entries()) {
    const label = 'Ingredients ' + (i + 2);
    check(!seen.has(alias(name)) && alias(name), label + ' · duplicate or missing name');
    seen.add(alias(name));
    if (status === 'REVIEW') {
      review.push(name);
      continue;
    }
    const existing = match(id, name, label),
      storageUnit = unit(u);
    check(storageUnit && ['NEW', 'EXISTING'].includes(status), label + ' · check unit and status');
    if (existing) {
      check(unit(existing.storageUnit || existing.unit) === storageUnit, label + ' · storage unit mismatch');
      continue;
    }
    const key =
      id || (alias(name) === 'coffeepowder' ? 'ing_coffee_powder' : 'ing_' + hash(alias(name)).slice(0, 20));
    check(
      status === 'NEW' &&
        /^ing_[a-z0-9_]{1,80}$/.test(key) &&
        ![...master, ...added].some((m) => m.id === key) &&
        (alias(name) !== 'coffeepowder' || storageUnit === 'g'),
      label + ' · check new ID or unit',
    );
    added.push({
      id: key,
      name,
      unit: storageUnit,
      storageUnit,
      consumptionUnit: storageUnit,
      active: true,
      costStatus: 'UNCOSTED',
      category: 'Raw materials',
      defaultClassification: 'RAW_MATERIAL',
      safetyStock: 0,
      reorderLevel: 0,
      tamilName: '',
    });
  }
  for (const [i, [ref, date, name, phone, key, item, q, u, rate, amount, payment, expiryDate]] of rows(
    draft.purchases,
    12,
  ).entries()) {
    const label = 'Purchase ' + (i + 1) + ' (' + (item || 'ingredient') + ', Excel row ' + (i + 2) + ')',
      ing = match(key, item, label),
      purchaseUnit = ['can','can (20 l)','can20'].includes(u.toLowerCase()) && ing?.id === 'ing_water' ? 'can20' : unit(u),
      storage = ing && unit(ing.storageUnit || ing.unit);
    check(
      ing && storage && purchaseUnit && base(storage) === base(purchaseUnit),
      label + ' · unknown ingredient or incompatible unit',
    );
    // # is outside the supplier invoice alphabet. Blank and #1 must share a claim.
    const withoutInvoice = !ref || /^#[1-9][0-9]{0,5}$/.test(ref);
    check(
      validDay(date) && date <= day && norm(name) && (withoutInvoice || /^[a-z0-9][a-z0-9_./-]{0,79}$/i.test(ref)),
      label + ' · check supplier, date and reference',
    );
    check(accounts.has(payment), label + ' · choose payment');
    check(
      expiryDate ? validDay(expiryDate) && expiryDate >= day : !ing.perishable,
      label + ' · valid expiry required for ' + item,
    );
    const micros = Math.round(Number(q)*1e6)*scale(purchaseUnit)/scale(storage);
    const qty = micros/1e6,
      netPaise = Math.round(+q * +rate * 100);
    check(
      /^\d+(\.\d{1,6})?$/.test(q) &&
        /^\d+(\.\d{1,2})?$/.test(rate) &&
        qty > 0 &&
        qty <= 1e8 &&
        Number.isSafeInteger(micros) &&
        (storage !== 'nos' || Number.isInteger(qty)) &&
        netPaise > 0 &&
        netPaise <= 1e10 &&
        (!amount || +amount === netPaise / 100),
      label + ' · check quantity, rate and amount',
    );
    const matches = [...vendors, ...suppliers].filter((s) => norm(s.name) === norm(name));
    let supplier = matches[0];
    const tel = phone.replace(/[ ()-]/g, '');
    check(
      matches.length <= 1 &&
        supplier?.active !== false &&
        (!tel || !supplier?.phone || supplier.phone.replace(/[ ()-]/g, '') === tel),
      label + ' · supplier conflict',
    );
    if (!supplier) {
      try {
        supplier = {
          ...validateSupplier({ name, phone: tel, creditDays: 0, gstin: '' }, vendors),
          active: true,
          id: 'sup_' + hash(norm(name)).slice(0, 24),
        };
      } catch {
        throw new ImportError(label + ' · check supplier details');
      }
      suppliers.push(supplier);
    }
    const invoiceNumber = withoutInvoice ? 'NO INVOICE ' + date + ' ' + (ref || '#1') : ref.toUpperCase(),
      year = +date.slice(0, 4) - Number(+date.slice(5, 7) < 4);
    const invoiceKey = JSON.stringify([supplier.id, year, invoiceNumber]);
    check(!prior.some((r) => r.invoiceKey === invoiceKey), label + (withoutInvoice ? ' · purchase already received. Check Import History before recording a separate purchase.' : ' · invoice already received'));
    const id = 'direct_' + hash(invoiceKey);
    const r = groups.get(id) ?? {
      id,
      branchId,
      invoiceKey,
      ...(withoutInvoice ? { withoutInvoice: true } : {}),
      invoiceNumber,
      invoiceDate: date,
      supplierId: supplier.id,
      supplier: name,
      payment,
      receivedBy: uid,
      receivedAt: now,
      totalPaise: 0,
      taxPaise: 0,
      lines: [],
      batches: [],
      movements: [],
    };
    check(r.invoiceDate === date, label + ' · invoice dates must match. Use the actual date for all lines on this invoice.');
    check(r.payment === payment, label + ' · payment methods differ on this invoice. Match the actual payment method (' + r.payment + ') or use the actual separate receipt.');
    check(!r.lines.some((l: any) => l.ingredientId === ing.id), label + ' · duplicate ingredient line — already listed on this invoice. Combine only quantities from the same actual purchase.');
    const batchId = 'lot_' + hash([id, ing.id]),
      unitCostPaise = netPaise / qty;
    check(
      Number.isSafeInteger(Math.round(unitCostPaise * 10000)) && unitCostPaise >= 0.0001,
      label + ' · unsupported cost precision',
    );
    r.lines.push({
      ingredientId: ing.id,
      name: ing.name,
      qty,
      storage,
      purchaseUnit,
      quantity: +q,
      rate: +rate,
      netPaise,
      expiryDate,
    });
    r.totalPaise += netPaise;
    r.batches.push({
      id: batchId,
      branchId,
      ingredientId: ing.id,
      supplierId: supplier.id,
      batchCode: invoiceNumber,
      initialQty: qty,
      remainingQty: qty,
      unitCostPaise,
      unitCostMicroPaise: Math.round(unitCostPaise * 10000),
      originalInvoiceTotalPaise: netPaise,
      remainingInvoiceValuePaise: netPaise,
      receivedAt: date + 'T00:00:00+05:30',
      ...(expiryDate ? { expiryDate } : {}),
      sourceType: 'PURCHASE',
      status: 'ACTIVE',
      idempotencyKey: batchId,
    });
    r.movements.push({
      id: 'mv_' + batchId,
      branchId,
      ingredientId: ing.id,
      batchId,
      movementType: 'GRN_IN',
      qtyDeltaBase: qty,
      unitCostPaise,
      totalCostPaise: netPaise,
      referenceId: id,
      actorUid: uid,
      createdAt: now,
      idempotencyKey: batchId,
    });
    groups.set(id, r);
  }
  const receipts = [...groups.values()];
  check(
    receipts.length + prior.length <= 1000 && (receipts.length || added.length),
    'Nothing new to import or receipt limit reached',
  );
  for (const r of receipts) {
    r.netPaise = r.totalPaise;
    const code = accounts.get(r.payment)!;
    r.journal = {
      ...createBalancedJournalEntry({
        id: 'je_' + r.id,
        branchId,
        referenceId: r.id,
        narration: 'Direct purchase ' + r.invoiceNumber,
        postedBy: uid,
        lines: [
          {
            accountCode: '1200',
            accountName: 'Inventory (FIFO Stock)',
            debitPaise: r.totalPaise,
            creditPaise: 0,
          },
          {
            accountCode: code,
            accountName:
              DEFAULT_CHART_OF_ACCOUNTS.find((a) => a.code === code)?.name || 'Accounts Payable (Suppliers)',
            creditPaise: r.totalPaise,
            debitPaise: 0,
          },
        ],
      }),
      date: r.invoiceDate + 'T00:00:00+05:30',
      createdAt: now,
    };
  }
  return { added, suppliers, receipts, review };
}

export async function inventoryImport(
  db: ReturnType<typeof createOpeningStore>,
  actor: { uid: string; role: string; branchId: string },
  input: any,
  googleSid?: string,
  androidDevice = false,
) {
  db.assertActor(actor);
  const { branchId, uid } = actor;
  check(db.opening && actor.role === 'OWNER', 'Owner required');
  const root = db.collection('posInventory').doc(branchId);
  return db.runTransaction(async (tx) => {
    const user = (await tx.get(db.collection('users').doc(uid))).data();
    const branch = (await tx.get(db.collection('branches').doc(branchId))).data();
    check(
      (separateCashierRecord(db,actor,user) || (user?.active === true &&
        user.uid === uid &&
        user.branchId === branchId &&
        user.role === 'OWNER')) &&
        branch?.active === true,
      'Inactive owner or branch',
    );
    const procurement = (await tx.get(db.collection('posProcurement').doc(branchId))).data();
    const manifest = (await tx.get(root)).data();
    async function list(path: string) {
      const ref = path === 'ingredients' ? db.collection(path) : root.collection(path);
      const snap = await tx.get(ref.limit(1001));
      check(snap.size <= 1000, 'Capacity reached');
      return snap.docs.map((d) => ({ ...d.data(), id: d.id }));
    }
    const master = await list('ingredients'),
      lots = await list('lots'),
      vendors = procurement?.suppliers ?? [];
    assertInventoryBaseline(manifest, branchId, master, lots);
    const history = await list('imports');
    if (!input) {
      const key = process.env.POS_OWNER_BROKER_KEY_HEX;
      const draftKey = key && /^[a-f0-9]{64}$/.test(key)
        ? createHmac('sha256', Buffer.from(key, 'hex'))
            .update(JSON.stringify(['inventory-local-draft-v1', 'paanagam', branchId, uid]))
            .digest('hex')
        : undefined;
      return { master, lots, vendors, history, draftKey };
    }
    const now = new Date().toISOString();
    const { added, suppliers, review, receipts } = planImport(
      input.draft,
      master,
      vendors,
      await list('purchaseReceipts'),
      branchId,
      uid,
      now,
    );
    const next = reconcileInventoryBaseline(
      branchId,
      [...master, ...added],
      [...lots, ...receipts.flatMap((r) => r.batches)],
    );
    const invoices = receipts.map(({ supplier, invoiceNumber, invoiceDate, payment, totalPaise, lines, withoutInvoice }) => ({
      ...(withoutInvoice ? { withoutInvoice: true } : {}),
      supplier,
      invoiceNumber,
      invoiceDate,
      payment,
      totalPaise,
      lines,
    }));
    const preview = {
      added,
      suppliers,
      review,
      invoices,
      totalPaise: invoices.reduce((s, r) => s + r.totalPaise, 0),
    };
    const secret = process.env.POS_OWNER_BROKER_KEY_HEX;
    check(secret && /^[a-f0-9]{64}$/.test(secret), 'Owner signing unavailable');
    const sign = (s: string) => createHmac('sha256', Buffer.from(secret, 'hex')).update(s).digest('hex');
    const revision = procurement?.revision ?? 0;
    const token = sign(
      (googleSid?(androidDevice?'entry-purchase-v1:paanagam:':'google-purchase-v1:paanagam:')+googleSid+':':'inventory-preview:') + hash([uid, branchId, revision, manifest.digest, input.draft, preview]),
    );
    if (!input.confirm) return { ...preview, token };
    check(input.confirm === token && history.length < 1000, 'Preview expired. Refresh inventory.');
    const audit = {
      id: hash([added, invoices]),
      branchId,
      uid,
      at: now,
      before: manifest.digest,
      after: next.digest,
      ...preview,
      ...(googleSid?{method:androidDevice?'android_device':'google_session',previewDigest:hash(token)}:{}),
    };
    const records = googleSid ? {
      lots: receipts.flatMap((r) => r.batches),
      movements: receipts.flatMap((r) => r.movements),
      journals: receipts.map((r) => r.journal),
      purchaseReceipts: receipts,
      manifest: { ...manifest, ...next },
    } : undefined;
    const payload = JSON.stringify({ added, suppliers, revision, audit, ...(records ? { records } : {}) }),
      deadline = Math.floor(Date.now() / 1000) + 25;
    tx.importMasters(
      uid,
      deadline,
      payload,
      sign((googleSid?[androidDevice?'entry-purchase-v1':'google-purchase-v1','pos','paanagam',branchId,uid,googleSid,deadline,payload]:
        ['inventory-v1',branchId,uid,deadline,payload]).join(':')),
    );
    if (!googleSid) {
      for (const r of receipts) {
        for (const b of r.batches) tx.create(root.collection('lots').doc(b.id), b);
        for (const m of r.movements) tx.create(root.collection('movements').doc(m.id), m);
        tx.create(root.collection('journals').doc(r.journal.id), r.journal);
        tx.create(root.collection('purchaseReceipts').doc(r.id), r);
      }
      tx.set(root, { ...manifest, ...next });
    }
    return { posted: audit.id };
  });
}
