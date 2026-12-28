import { createHmac, randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canUseFinance, financeCommand, handleFinanceRequest } from './ownerFinance';
import { effectiveRows, filterRows, parseEntryInput, summarize, toCsv, istToday, type FinanceRow } from './ownerFinanceModel';

const owner = { ok: true, role: 'OWNER', userId: '11111111-1111-4111-8111-111111111111', aal: 'aal2', organizationId: 'paanagam', outletId: 'branch_valayapatty' };
const pdf = Buffer.from('%PDF-1.4 synthetic bill').toString('base64');
const base = { idempotencyKey: randomUUID(), entryType: 'DAILY', category: 'RAW_MATERIALS', amountPaise: 25000, paymentMethod: 'UPI', occurredOn: '2026-12-10', payee: 'Milk Supplier', description: 'Milk 10 L' };
const parse = (o: object = {}) => parseEntryInput({ ...base, ...o }, '2026-12-16');
afterEach(() => vi.unstubAllEnvs());

let n = 0;
const row = (o: Partial<FinanceRow>): FinanceRow => ({
  id: randomUUID(), seq: ++n, kind: 'ENTRY', entryType: 'DAILY', category: 'RENT', direction: 'OUT', amountPaise: 100, paymentMethod: 'CASH',
  occurredOn: '2026-12-10', payee: 'P', supplierPhone: '', supplierGstin: '', invoiceRef: '', description: 'd', reversesId: null, reason: '',
  attachmentName: '', createdBy: owner.userId, createdAt: '2026-12-10T00:00:00Z', ...o,
});

describe('entry validation', () => {
  it('normalises a valid expense and supplier details', () => {
    const e = parse({ supplierPhone: '+91 98765-43210', supplierGstin: '33abcde1234f1z5', invoiceRef: 'INV-001', attachment: { name: 'bill (1).pdf', mime: 'application/pdf', base64: pdf } });
    expect(e).toMatchObject({ supplierPhone: '+919876543210', supplierGstin: '33ABCDE1234F1Z5', invoiceRef: 'INV-001', confirmDuplicate: false });
    expect(e.attachment?.name).toBe('bill 1.pdf');
  });
  it.each([
    [{ amountPaise: 0 }], [{ amountPaise: 10.5 }], [{ amountPaise: -1 }], [{ amountPaise: 1_000_000_001 }], [{ entryType: 'SALE' }], [{ paymentMethod: 'CARD' }],
    [{ occurredOn: '2026-12-17' }], [{ occurredOn: '2019-12-31' }], [{ occurredOn: '2026-02-30' }], [{ category: 'FOOD' }], [{ payee: '' }], [{ description: '' }],
    [{ idempotencyKey: 'x' }], [{ supplierPhone: '123' }], [{ supplierGstin: 'BAD' }], [{ invoiceRef: '=cmd' }],
    [{ entryType: 'PETTY_CASH', paymentMethod: 'UPI' }],
    [{ attachment: { name: 'x', mime: 'text/html', base64: pdf } }],
    [{ attachment: { name: 'x', mime: 'application/pdf', base64: Buffer.from('not a pdf at all!!').toString('base64') } }],
    [{ attachment: { name: 'x', mime: 'image/png', base64: pdf } }],
  ])('rejects %j', o => { expect(() => parse(o)).toThrow(); });
  it('allows capital without a description and fixes its category', () => {
    expect(parse({ entryType: 'OWNER_CAPITAL', category: 'ANYTHING', description: '', payee: 'Owner' })).toMatchObject({ category: 'OWNER_CAPITAL' });
    expect(parse({ entryType: 'EQUIPMENT', category: 'X' }).category).toBe('EQUIPMENT');
  });
  it('computes today in IST', () => { expect(istToday(Date.parse('2026-12-16T20:00:00Z'))).toBe('2026-12-17'); });
});

describe('ledger summaries', () => {
  it('starts from zero with no transactions', () => {
    const s = summarize([]);
    expect(s).toMatchObject({ investedPaise: 0, spentPaise: 0, availablePaise: 0, overdrawn: false, byCategory: [], byType: [] });
    expect(s.byMethod.CASH).toEqual({ inPaise: 0, outPaise: 0, balancePaise: 0 });
  });
  it('totals investments, spend, categories and per-method funds', () => {
    const rows = [
      row({ entryType: 'OWNER_CAPITAL', category: 'OWNER_CAPITAL', direction: 'IN', amountPaise: 1_000_000, paymentMethod: 'BANK' }),
      row({ entryType: 'ADDITIONAL_CAPITAL', category: 'ADDITIONAL_CAPITAL', direction: 'IN', amountPaise: 200_000, paymentMethod: 'CASH' }),
      row({ entryType: 'EQUIPMENT', category: 'EQUIPMENT', amountPaise: 300_000, paymentMethod: 'BANK' }),
      row({ category: 'RENT', amountPaise: 50_000, paymentMethod: 'UPI' }),
      row({ category: 'RENT', amountPaise: 10_000, paymentMethod: 'CASH' }),
      row({ entryType: 'PETTY_CASH', category: 'OTHER', amountPaise: 5_000, paymentMethod: 'CASH' }),
    ];
    const s = summarize(rows);
    expect(s).toMatchObject({ investedPaise: 1_200_000, spentPaise: 365_000, availablePaise: 835_000 });
    expect(s.byMethod.BANK.balancePaise).toBe(700_000);
    expect(s.byMethod.CASH.balancePaise).toBe(185_000);
    expect(s.byMethod.UPI.balancePaise).toBe(-50_000);
    expect(s.byCategory[0]).toEqual({ category: 'EQUIPMENT', count: 1, totalPaise: 300_000 });
    expect(s.byCategory.find(c => c.category === 'RENT')).toEqual({ category: 'RENT', count: 2, totalPaise: 60_000 });
  });
  it('removes reversed entries from totals without deleting them', () => {
    const a = row({ amountPaise: 700 });
    const rev = row({ kind: 'REVERSAL', reversesId: a.id, amountPaise: 700, reason: 'Wrong amount' });
    const rows = [a, rev, row({ amountPaise: 300 })];
    expect(summarize(rows).spentPaise).toBe(300);
    expect(effectiveRows(rows)).toHaveLength(1);
    expect(filterRows(rows, { status: 'REVERSED' })).toHaveLength(2);
    expect(filterRows(rows, { status: 'ACTIVE' })).toHaveLength(1);
  });
  it('filters by date, type, method and text', () => {
    const rows = [row({ occurredOn: '2026-12-01', payee: 'Gas Agency' }), row({ occurredOn: '2026-12-15', paymentMethod: 'UPI', invoiceRef: 'ABC-9' })];
    expect(filterRows(rows, { from: '2026-12-10' })).toHaveLength(1);
    expect(filterRows(rows, { to: '2026-12-10' })).toHaveLength(1);
    expect(filterRows(rows, { method: 'UPI' })).toHaveLength(1);
    expect(filterRows(rows, { text: 'abc-9' })).toHaveLength(1);
    expect(filterRows(rows, { text: 'gas' })).toHaveLength(1);
  });
});

describe('CSV export', () => {
  it('escapes quotes and neutralises spreadsheet formulas', () => {
    const a = row({ payee: '=HYPERLINK("x")', description: 'tea, "special"' });
    const csv = toCsv([a, row({ kind: 'REVERSAL', reversesId: a.id, reason: '+bad' })]);
    expect(csv.startsWith('﻿Entry no,Date')).toBe(true);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('"tea, ""special"""');
    expect(csv).toContain(`'+bad`);
    expect(csv).toMatch(/Reversed/);
    expect(csv).toMatch(/Reversal/);
  });
});

describe('owner-only signed access', () => {
  const rows = { rows: [{ result: { rows: [] } }] };
  it('rejects every non-owner, weak-session or foreign-scope caller without touching the database', async () => {
    vi.stubEnv('POS_OWNER_BROKER_KEY_HEX', 'a'.repeat(64));
    const query = vi.fn();
    for (const change of [{ role: 'BRANCH_MANAGER' }, { role: 'CASHIER' }, { role: 'INVENTORY_MANAGER' }, { aal: 'aal1' }, { ok: false }, { outletId: 'ALL' }, { organizationId: 'other' }]) {
      expect(canUseFinance({ ...owner, ...change })).toBe(false);
      await expect(financeCommand(query, { ...owner, ...change }, 'list')).rejects.toMatchObject({ status: 403 });
    }
    await expect(financeCommand(query, owner, 'drop')).rejects.toMatchObject({ status: 403 });
    expect(query).not.toHaveBeenCalled();
  });
  it('signs a short-lived proof bound to the owner and payload', async () => {
    const key = 'b'.repeat(64);
    vi.stubEnv('POS_OWNER_BROKER_KEY_HEX', key);
    const query = vi.fn().mockResolvedValue(rows);
    await financeCommand(query, owner, 'create', base);
    const [sql, args] = query.mock.calls[0];
    expect(sql).toContain('pos.finance_command_v1');
    const [actor, deadline, payload, proof] = args;
    expect(actor).toBe(owner.userId);
    expect(Number(deadline) - Date.now() / 1000).toBeLessThanOrEqual(20);
    const expected = createHmac('sha256', Buffer.from(key, 'hex')).update(['finance-v1', 'pos', 'paanagam', 'branch_valayapatty', actor, deadline, payload].join(':')).digest('hex');
    expect(proof).toBe(expected);
    expect(JSON.parse(payload).entry.amountPaise).toBe(25000);
  });
  it('only signs explicit drawer-linked cash capital when enabled for an owner', async () => {
    vi.stubEnv('POS_OWNER_BROKER_KEY_HEX','b'.repeat(64));
    vi.stubEnv('POS_DRAWER_CAPITAL_ENABLED','0');
    const query=vi.fn().mockResolvedValue(rows);
    const input={...base,entryType:'ADDITIONAL_CAPITAL',paymentMethod:'CASH',payee:'Owner',description:'Owner capital',invoiceRef:'DRAWER-1',drawerShiftId:randomUUID()};
    await expect(financeCommand(query,owner,'createDrawerCapital',input)).rejects.toMatchObject({code:'DRAWER_CAPITAL_DISABLED'});
    vi.stubEnv('POS_DRAWER_CAPITAL_ENABLED','1');
    await expect(financeCommand(query,{...owner,role:'CASHIER'},'createDrawerCapital',input)).rejects.toMatchObject({status:403});
    await expect(financeCommand(query,owner,'create',input)).rejects.toMatchObject({code:'INVALID_DRAWER_CAPITAL'});
    for(const patch of [{paymentMethod:'BANK'},{drawerShiftId:'other'},{confirmDuplicate:true},{invoiceRef:''},{description:''}]){
      await expect(financeCommand(query,owner,'createDrawerCapital',{...input,...patch})).rejects.toMatchObject({code:'INVALID_DRAWER_CAPITAL'});
    }
    expect(query).not.toHaveBeenCalled();
    await financeCommand(query,owner,'createDrawerCapital',input);
    expect(JSON.parse(query.mock.calls[0][1][2])).toMatchObject({op:'createDrawerCapital',entry:{drawerShiftId:input.drawerShiftId,paymentMethod:'CASH'}});
  });
  it('fails closed without a broker key and validates reversals', async () => {
    const query = vi.fn().mockResolvedValue(rows);
    await expect(financeCommand(query, owner, 'list')).rejects.toMatchObject({ status: 503 });
    vi.stubEnv('POS_OWNER_BROKER_KEY_HEX', 'c'.repeat(64));
    await expect(financeCommand(query, owner, 'reverse', { entryId: randomUUID(), idempotencyKey: randomUUID(), reason: 'no' })).rejects.toThrow();
    await expect(financeCommand(query, owner, 'attachment', { entryId: 'x' })).rejects.toThrow();
    expect(query).not.toHaveBeenCalled();
  });
  it('maps database duplicate errors to safe codes only', async () => {
    vi.stubEnv('POS_OWNER_BROKER_KEY_HEX', 'd'.repeat(64));
    const runtime = (message: string) => ({ authorize: async () => owner, scope: {}, query: async () => { throw Object.assign(Error(message), { code: 'P0001' }); } });
    expect(await handleFinanceRequest(runtime('DUPLICATE_INVOICE'), 'Bearer x', { op: 'create', input: base })).toEqual({ status: 409, body: { ok: false, code: 'DUPLICATE_INVOICE' } });
    expect(await handleFinanceRequest(runtime('relation secret_table failed'), 'Bearer x', { op: 'list' })).toEqual({ status: 503, body: { ok: false, code: 'UNAVAILABLE' } });
    expect(await handleFinanceRequest(runtime('x'), 'Bearer x', { op: 'create', input: { ...base, amountPaise: -5 } })).toEqual({ status: 422, body: { ok: false, code: 'INVALID_AMOUNT' } });
    const denied = { authorize: async () => ({ ok: false, status: 403 }), scope: {}, query: vi.fn() };
    expect(await handleFinanceRequest(denied, 'Bearer x', { op: 'list' })).toEqual({ status: 403, body: { ok: false } });
    expect(denied.query).not.toHaveBeenCalled();
  });
});
