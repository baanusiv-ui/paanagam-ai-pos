import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { connectFirestoreEmulator, collection, doc, getDoc, getDocs, getFirestore, query, setDoc, terminate, updateDoc, where, type Firestore } from 'firebase/firestore';
import { createFirestoreOutboxClient } from '../services/firestoreWhatsAppOutbox';

const emulator = process.env.FIRESTORE_EMULATOR_HOST;
const projectId = 'demo-paanagam-pos';

if (emulator !== undefined && !/^(127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(emulator)) {
  throw new Error('Firestore authorization tests require a loopback emulator.');
}

describe.skipIf(!emulator)('POS Firestore authorization (emulator only)', () => {
  const prefix = 'sec_' + randomUUID().replace(/-/g, '');
  const branchA = prefix + '_a';
  const branchB = prefix + '_b';
  const cashier = prefix + '_cashier';
  const manager = prefix + '_manager';
  const owner = prefix + '_owner';
  const customer = prefix + '_customer';
  const inactive = prefix + '_inactive';
  const apps: { app: FirebaseApp; db: Firestore }[] = [];
  const now = '2026-01-01T00:00:00.000Z';
  const sale = (id: string, branchId: string, cashierUid: string) => ({
    id, branchId, cashierUid, billNumber: id, shiftId: prefix + '_shift',
    orderType: 'DINE_IN', subtotalPaise: 1000, discountPaise: 0, taxPaise: 0,
    totalPaise: 1000, paymentMethod: 'CASH', paymentStatus: 'PAID', kdsStatus: 'NEW',
    createdAt: now,
  });
  const onlineOrder = (id: string, branchId: string) => ({
    id, externalOrderId: id, sourceProjectId: 'paanagam-website',
    channel: 'WEBSITE', branchId, totalPaise: 1000, status: 'PENDING_REVIEW', createdAt: now,
  });
  function client(uid?: string) {
    const app = initializeApp({ projectId, apiKey: 'demo-key' }, randomUUID());
    const db = getFirestore(app);
    const url = new URL('http://' + emulator);
    connectFirestoreEmulator(db, url.hostname, Number(url.port), uid ? {
      mockUserToken: { sub: uid, email_verified: true },
    } : undefined);
    apps.push({ app, db });
    return db;
  }

  beforeAll(async () => {
    const db = createFirestoreOutboxClient(projectId, '(default)');
    const batch = db.batch();
    for (const branch of [branchA, branchB]) {
      batch.set(db.collection('branches').doc(branch), { id: branch });
    }
    for (const [uid, role, active] of [
      [cashier, 'CASHIER', true], [manager, 'BRANCH_MANAGER', true], [owner, 'OWNER', true],
      [customer, 'CUSTOMER', true], [inactive, 'CASHIER', false],
    ] as const) {
      batch.set(db.collection('users').doc(uid), { uid, role, active, branchId: branchA });
    }
    batch.set(db.collection('sales').doc(prefix + '_existingA'), sale(prefix + '_existingA', branchA, cashier));
    batch.set(db.collection('sales').doc(prefix + '_existingB'), sale(prefix + '_existingB', branchB, cashier));
    batch.set(db.collection('onlineOrderRequests').doc(prefix + '_orderA'), onlineOrder(prefix + '_orderA', branchA));
    batch.set(db.collection('onlineOrderRequests').doc(prefix + '_orderB'), onlineOrder(prefix + '_orderB', branchB));
    await batch.commit();
  }, 20000);

  it('allows legacy recipe headers but denies replacing a stored full BOM with a header', async () => {
    const id = prefix + '_bom';
    const header = {id, productId:id, name:'Synthetic recipe', targetType:'FINISHED_PRODUCT',
      version:1, yieldPortions:1, approved:false, updatedByUid:owner, updatedAt:now};
    const ref = doc(client(owner), 'bomRecipes', id);
    await expect(setDoc(ref, header)).resolves.toBeUndefined();
    const admin = createFirestoreOutboxClient(projectId, '(default)');
    await admin.collection('bomRecipes').doc(id).set({...header, ingredients:[{ingredientId:'fixture',qtyPerBatch:2,unit:'g'}]});
    await expect(setDoc(ref, {...header, version:2})).rejects.toMatchObject({code:'permission-denied'});
  }, 20000);

  afterAll(async () => {
    await Promise.all(apps.map(async ({ app, db }) => { await terminate(db); await deleteApp(app); }));
  }, 20000);

  it('permits an assigned active cashier to create a sale', async () => {
    const id = prefix + '_allowed';
    await expect(setDoc(doc(client(cashier), 'sales', id), sale(id, branchA, cashier))).resolves.toBeUndefined();
  }, 20000);

  it('denies customer, inactive staff, and cross-branch sale creation', async () => {
    for (const [uid, branch] of [[customer, branchA], [inactive, branchA], [cashier, branchB]]) {
      const id = prefix + '_' + randomUUID();
      await expect(setDoc(doc(client(uid), 'sales', id), sale(id, branch, uid))).rejects.toMatchObject({ code: 'permission-denied' });
    }
  }, 20000);

  it('denies cross-branch reads while allowing same-branch manager access', async () => {
    const db = client(manager);
    await expect(getDoc(doc(db, 'sales', prefix + '_existingA'))).resolves.toMatchObject({ id: prefix + '_existingA' });
    await expect(getDoc(doc(db, 'sales', prefix + '_existingB'))).rejects.toMatchObject({ code: 'permission-denied' });
  }, 20000);

  it('prevents customer, inactive and cross-branch petty cash and journal writes', async () => {
    for (const [uid, branch] of [[customer, branchA], [inactive, branchA], [cashier, branchB], [manager, branchB]]) {
      const db = client(uid);
      const id = prefix + '_' + randomUUID();
      const expense = { id, branchId: branch, shiftId: prefix + '_shift', voucherNumber: 'TEST', category: 'supplies', payee: 'Fixture', amountPaise: 100, approvalStatus: 'PENDING', postedToDailyExpense: false, createdByUid: uid, createdAt: now };
      const journal = { id, branchId: branch, referenceId: 'fixture', narration: 'Test journal', totalDebitPaise: 100, totalCreditPaise: 100, postedByUid: uid, createdAt: now };
      await expect(setDoc(doc(db, 'pettyCashExpenses', id), expense)).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(setDoc(doc(db, 'journalEntries', id), journal)).rejects.toMatchObject({ code: 'permission-denied' });
    }
  }, 20000);

  it('permits an assigned cashier to create pending petty cash and balanced journal records', async () => {
    const db = client(cashier);
    const id = prefix + '_finance';
    const expense = { id, branchId: branchA, shiftId: prefix + '_shift', voucherNumber: 'TEST', category: 'supplies', payee: 'Fixture', amountPaise: 100, approvalStatus: 'PENDING', postedToDailyExpense: false, createdByUid: cashier, createdAt: now };
    const journal = { id, branchId: branchA, referenceId: 'fixture', narration: 'Test journal', totalDebitPaise: 100, totalCreditPaise: 100, postedByUid: cashier, createdAt: now };
    await expect(setDoc(doc(db, 'pettyCashExpenses', id), expense)).resolves.toBeUndefined();
    await expect(setDoc(doc(db, 'journalEntries', id), journal)).resolves.toBeUndefined();
    await expect(setDoc(doc(db, 'pettyCashExpenses', id + '_forged'), { ...expense, id: id + '_forged', postedToDailyExpense: true })).rejects.toMatchObject({ code: 'permission-denied' });
  }, 20000);

  it('fences legacy writes at shared initialization and denies direct shared writes', async () => {
    const db = createFirestoreOutboxClient(projectId, '(default)');
    const branch = prefix + '_cutover';
    const uid = prefix + '_cutover_cashier';
    const batch = db.batch();
    batch.set(db.doc('branches/' + branch), { id: branch });
    batch.set(db.doc('users/' + uid), { uid, role: 'CASHIER', active: true, branchId: branch });
    batch.set(db.doc('posInventory/' + branch), { branchId: branch });
    await batch.commit();

    const browser = client(uid);
    const id = prefix + '_legacy_blocked';
    await expect(setDoc(doc(browser, 'sales', id), sale(id, branch, uid)))
      .rejects.toMatchObject({ code: 'permission-denied' });
    for (const path of [
      'posInventory/' + branch,
      'posInventory/' + branch + '/checkoutCommands/' + id,
      'posProcurement/' + branch + '/receiptPostingCommands/' + id,
      'posReceiptInvoiceClaims/' + id,
    ]) {
      await expect(setDoc(doc(browser, path), { branchId: branch })).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(getDoc(doc(browser, path))).rejects.toMatchObject({ code: 'permission-denied' });
    }
    await expect(setDoc(doc(browser, 'users', uid), { role: 'OWNER' }, { merge: true }))
      .rejects.toMatchObject({ code: 'permission-denied' });
  }, 20000);

  it('restricts online order reads, queries and writes to the assigned branch', async () => {
    const db = client(cashier);
    const same = doc(db, 'onlineOrderRequests', prefix + '_orderA');
    const other = doc(db, 'onlineOrderRequests', prefix + '_orderB');
    await expect(getDoc(same)).resolves.toMatchObject({ id: prefix + '_orderA' });
    await expect(getDoc(other)).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDocs(query(collection(db, 'onlineOrderRequests'), where('branchId', '==', branchA)))).resolves.toBeDefined();
    await expect(getDocs(collection(db, 'onlineOrderRequests'))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(updateDoc(same, { status: 'ACCEPTED' })).resolves.toBeUndefined();
    await expect(updateDoc(other, { status: 'ACCEPTED' })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(updateDoc(same, { branchId: branchB })).rejects.toMatchObject({ code: 'permission-denied' });
    const id = prefix + '_newOrder';
    await expect(setDoc(doc(db, 'onlineOrderRequests', id), onlineOrder(id, branchB))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(db, 'onlineOrderRequests', id), onlineOrder(id, branchA))).resolves.toBeUndefined();
    await expect(getDoc(doc(client(inactive), 'onlineOrderRequests', prefix + '_orderA'))).rejects.toMatchObject({ code: 'permission-denied' });
  }, 20000);

  it('denies all browser access to backend-only export replay claims', async () => {
    const admin = createFirestoreOutboxClient(projectId, '(default)');
    const owner = prefix + '_replay_owner';
    const claimId = prefix + '_replay_claim';
    const claims = 'posIntelligenceExportNonces';
    const batch = admin.batch();
    batch.set(admin.collection('users').doc(owner), { uid: owner, role: 'OWNER', active: true, branchId: branchA });
    batch.set(admin.collection('admins').doc(owner), { uid: owner });
    batch.set(admin.collection(claims).doc(claimId), { expiresAtSec: 1800000000 });
    await batch.commit();
    for (const uid of [undefined, cashier, manager, owner]) {
      const db = client(uid);
      const existing = doc(db, claims, claimId);
      await expect(getDoc(existing)).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(getDocs(collection(db, claims))).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(updateDoc(existing, { expiresAtSec: 1 })).rejects.toMatchObject({ code: 'permission-denied' });
      await expect(setDoc(doc(db, claims, prefix + '_forged'), { expiresAtSec: 1 })).rejects.toMatchObject({ code: 'permission-denied' });
    }
    expect((await admin.collection(claims).doc(claimId).get()).get('expiresAtSec')).toBe(1800000000);
  }, 30000);

  it('denies anonymous access to the connection test document', async () => {
    await expect(getDoc(doc(client(), 'test', 'connection'))).rejects.toMatchObject({ code: 'permission-denied' });
  }, 20000);

  it('denies anonymous sale reads, writes and enumeration', async () => {
    const db = client();
    const id = prefix + '_anonymous_sale';
    await expect(getDoc(doc(db, 'sales', prefix + '_existingA'))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(setDoc(doc(db, 'sales', id), sale(id, branchA, cashier))).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(getDocs(collection(db, 'sales'))).rejects.toMatchObject({ code: 'permission-denied' });
  }, 20000);

  it('accepts audit events only with the active staff profile role and outlet', async () => {
    const id = prefix + '_audit';
    const event = { id, actorUid: cashier, actorRole: 'CASHIER', branchId: branchA, action: 'test', createdAt: now };
    const db = client(cashier);
    await expect(setDoc(doc(db, 'auditLogs', id), event)).resolves.toBeUndefined();
    for (const [suffix, override] of [
      ['role', { actorRole: 'OWNER' }],
      ['outlet', { branchId: branchB }],
    ] as const) {
      const forgedId = id + '_' + suffix;
      await expect(setDoc(doc(db, 'auditLogs', forgedId), { ...event, id: forgedId, ...override }))
        .rejects.toMatchObject({ code: 'permission-denied' });
    }
    const customerId = id + '_customer';
    await expect(setDoc(doc(client(customer), 'auditLogs', customerId), {
      ...event, id: customerId, actorUid: customer, actorRole: 'CUSTOMER',
    })).rejects.toMatchObject({ code: 'permission-denied' });
  }, 20000);
});
