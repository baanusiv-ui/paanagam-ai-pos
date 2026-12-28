// Real PostgreSQL verification of supabase-runtime/finance.sql. Disposable loopback database only; synthetic data.
// Run: POS_FINANCE_PG_TEST=1 POS_FINANCE_PG_URL=postgres://user:pw@127.0.0.1:5432/postgres npx vitest run src/services/ownerFinancePg.test.ts
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { financeCommand } from './ownerFinance';
import { summarize, parseEntryInput, type FinanceRow } from './ownerFinanceModel';

const enabled = process.env.POS_FINANCE_PG_TEST === '1' && /^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)[:/]/.test(process.env.POS_FINANCE_PG_URL ?? '');
const require = createRequire(import.meta.url);
const KEY = 'ab'.repeat(32);
const ownerId = randomUUID(), cashierId = randomUUID();
const access = { ok: true, role: 'OWNER', userId: ownerId, aal: 'aal2', organizationId: 'paanagam', outletId: 'branch_valayapatty' };
const pdf = Buffer.from('%PDF-1.4 synthetic bill').toString('base64');
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(Date.now());
const entry = (o: object = {}) => ({ idempotencyKey: randomUUID(), entryType: 'DAILY', category: 'RAW_MATERIALS', amountPaise: 25000, paymentMethod: 'UPI', occurredOn: today, payee: 'Milk Supplier', description: 'Milk 10 L', ...o });

describe.skipIf(!enabled)('finance.sql on PostgreSQL', () => {
  let admin: any, db: any, dbName = 'finance_ci_' + randomUUID().replace(/-/g, '').slice(0, 12);
  const query = (sql: string, args: any[] = []) => db.query(sql, args) as Promise<{ rows: { result: any }[] }>;
  const run = (op: string, input?: unknown, who = access) => financeCommand(query, who, op, input);
  const list = async () => (await run('list')).rows as FinanceRow[];

  beforeAll(async () => {
    vi.stubEnv('POS_OWNER_BROKER_KEY_HEX', KEY);
    const { Client } = require('../../supabase-runtime/node_modules/pg');
    admin = new Client({ connectionString: process.env.POS_FINANCE_PG_URL });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    const url = new URL(process.env.POS_FINANCE_PG_URL!); url.pathname = '/' + dbName;
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    for (const r of ['anon', 'authenticated', 'service_role', 'paanagam_pos_runtime'])
      await admin.query(`do $$ begin if not exists(select from pg_roles where rolname='${r}') then create role ${r} nologin; end if; end $$`);
    await db.query(`create schema extensions; create extension pgcrypto schema extensions; create schema pos;
      grant usage on schema pos to paanagam_pos_runtime, anon, authenticated;
      create table pos.owner_broker_key(singleton boolean primary key default true, material bytea not null);
      insert into pos.owner_broker_key(material) values (decode('${KEY}','hex'));
      create table pos.auth_memberships(user_id uuid, organization_id text, outlet_id text, status text, role text);
      insert into pos.auth_memberships values ('${ownerId}','paanagam','branch_valayapatty','active','OWNER'),
        ('${cashierId}','paanagam','branch_valayapatty','active','CASHIER');`);
    await db.query(`create table pos.checkout_candidate_documents(
      organization_id text not null,outlet_id text not null,collection_path text not null,document_id text not null,
      body jsonb not null,updated_at timestamptz default now(),primary key(organization_id,outlet_id,collection_path,document_id))`);
    await db.query(readFileSync('supabase-runtime/finance.sql', 'utf8'));
    vi.stubEnv('POS_DRAWER_CAPITAL_ENABLED','1');
  });
  afterAll(async () => {
    await db?.end();
    await admin?.query(`drop database if exists ${dbName}`);
    await admin?.end();
    vi.unstubAllEnvs();
  });

  it('starts with zero balances and no seeded transactions', async () => {
    expect(await list()).toEqual([]);
    expect(summarize([])).toMatchObject({ investedPaise: 0, spentPaise: 0, availablePaise: 0 });
    expect((await run('audit')).rows).toEqual([]);
  });

  it('records capital, equipment and expenses with supplier, invoice and bill attachment', async () => {
    await run('create', entry({ entryType: 'OWNER_CAPITAL', category: 'x', amountPaise: 5_000_000, paymentMethod: 'BANK', payee: 'Owner', description: '' }));
    await run('create', entry({ entryType: 'EQUIPMENT', amountPaise: 1_200_000, paymentMethod: 'BANK', payee: 'Cafe Machines', description: 'Espresso machine', invoiceRef: 'CM/2026/17', supplierPhone: '9876543210', supplierGstin: '33ABCDE1234F1Z5', attachment: { name: 'machine.pdf', mime: 'application/pdf', base64: pdf } }));
    await run('create', entry({ entryType: 'PETTY_CASH', category: 'HOUSEKEEPING', amountPaise: 4_000, paymentMethod: 'CASH', payee: 'Local shop', description: 'Cleaning cloth' }));
    const rows = await list();
    expect(rows).toHaveLength(3);
    expect(rows[1]).toMatchObject({ invoiceRef: 'CM/2026/17', supplierPhone: '9876543210', attachmentName: 'machine.pdf', category: 'EQUIPMENT', direction: 'OUT' });
    expect(summarize(rows)).toMatchObject({ investedPaise: 5_000_000, spentPaise: 1_204_000, availablePaise: 3_796_000 });
    const file = await run('attachment', { entryId: rows[1].id });
    expect(Buffer.from(file.base64, 'base64').toString()).toContain('%PDF-1.4');
    expect((await run('audit')).rows).toHaveLength(3);
  });

  it('replays an idempotency key without creating a second row', async () => {
    const e = entry({ payee: 'Tea Dust Co', amountPaise: 777 });
    const first = await run('create', e), again = await run('create', e);
    expect(again).toMatchObject({ id: first.id, deduplicated: true });
    expect((await list()).filter(r => r.amountPaise === 777)).toHaveLength(1);
  });

  it('blocks duplicate invoices and unconfirmed identical entries', async () => {
    await expect(run('create', entry({ entryType: 'EQUIPMENT', amountPaise: 99, payee: 'cafe machines', invoiceRef: 'cm/2026/17', description: 'other' }))).rejects.toMatchObject({ code: 'DUPLICATE_INVOICE' });
    const e = { payee: 'Gas Agency', description: 'LPG cylinder', amountPaise: 160000 };
    await run('create', entry(e));
    await expect(run('create', entry(e))).rejects.toMatchObject({ code: 'DUPLICATE_ENTRY' });
    await run('create', entry({ ...e, confirmDuplicate: true }));
  });

  it('corrects through audited reversals, never deletion', async () => {
    const before = await list();
    const target = before.find(r => r.invoiceRef === 'CM/2026/17')!;
    const reverse = (id: string, reason = 'Entered against wrong supplier') => run('reverse', { entryId: id, idempotencyKey: randomUUID(), reason });
    await reverse(target.id);
    const after = await list();
    expect(after).toHaveLength(before.length + 1);
    expect(after.find(r => r.id === target.id)).toBeTruthy();
    expect(after.at(-1)).toMatchObject({ kind: 'REVERSAL', reversesId: target.id, amountPaise: 1_200_000, reason: 'Entered against wrong supplier' });
    expect(summarize(after).spentPaise).toBe(summarize(before).spentPaise - 1_200_000);
    await expect(reverse(target.id)).rejects.toMatchObject({ code: 'ALREADY_REVERSED' });
    await expect(reverse(after.at(-1)!.id)).rejects.toMatchObject({ code: 'ENTRY_NOT_FOUND' });
    // The invoice number can be reused once the original is reversed.
    await run('create', entry({ entryType: 'EQUIPMENT', amountPaise: 1_250_000, paymentMethod: 'BANK', payee: 'Cafe Machines', invoiceRef: 'CM/2026/17', description: 'Espresso machine (corrected)' }));
    const audit = (await run('audit')).rows;
    expect(audit.some((a: any) => a.action === 'REVERSE' && a.detail.reason.includes('wrong supplier'))).toBe(true);
    expect(audit[0].id).toBeGreaterThan(audit.at(-1).id);
  });

  it('links capital to one open shift, deduplicates and reverses atomically without rewriting opening cash', async () => {
    const shift = randomUUID();
    const record = {id:shift,branchId:'branch_valayapatty',deviceId:'express',status:'OPEN',openedAt:new Date().toISOString(),openingCashPaise:0};
    await db.query("insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values ('paanagam','branch_valayapatty','shifts',$1,$2)",[shift, JSON.stringify(record)]);
    const readShift=async()=> (await db.query("select body from pos.checkout_candidate_documents where document_id=$1",[shift])).rows[0].body;
    const capital=entry({entryType:'ADDITIONAL_CAPITAL',amountPaise:98500,paymentMethod:'CASH',payee:'Owner',description:'Owner cash physically added',invoiceRef:'DRAWER-TEST-1',drawerShiftId:shift});
    const before=(await list()).length;
    await db.query('set role paanagam_pos_runtime');
    let first:any;
    try{first=await run('createDrawerCapital',capital);}finally{await db.query('reset role');}
    expect((await readShift())).toMatchObject({openingCashPaise:0,drawerCapitalPaise:98500});
    expect(await run('createDrawerCapital',capital)).toMatchObject({id:first.id,deduplicated:true});
    await expect(run('createDrawerCapital',{...capital,amountPaise:99000})).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'});
    await expect(run('createDrawerCapital',{...capital,idempotencyKey:randomUUID(),payee:'Other'})).rejects.toMatchObject({code:'DUPLICATE_INVOICE'});
    await expect(run('createDrawerCapital',{...capital,idempotencyKey:randomUUID(),drawerShiftId:randomUUID()})).rejects.toMatchObject({code:'DRAWER_SHIFT_NOT_OPEN'});
    expect((await list()).length).toBe(before+1);
    expect((await list()).find(r=>r.id===first.id)).toMatchObject({drawerShiftId:shift,amountPaise:98500});
    await run('reverse',{entryId:first.id,idempotencyKey:randomUUID(),reason:'Synthetic reversal while open'});
    expect(await readShift()).toMatchObject({openingCashPaise:0,drawerCapitalPaise:0});
    const next=await run('createDrawerCapital',{...capital,idempotencyKey:randomUUID(),invoiceRef:'DRAWER-TEST-2'});
    await db.query("update pos.checkout_candidate_documents set body=jsonb_set(body,'{status}',to_jsonb($2::text)) where document_id=$1",[shift,'CLOSED']);
    await expect(run('reverse',{entryId:next.id,idempotencyKey:randomUUID(),reason:'Closed shift cannot be rewritten'})).rejects.toMatchObject({code:'DRAWER_SHIFT_NOT_OPEN'});
    expect(await readShift()).toMatchObject({openingCashPaise:0,drawerCapitalPaise:98500,status:'CLOSED'});
  });

  it('is append-only even for the table owner', async () => {
    for (const sql of ['update pos.finance_entries set amount_paise=1', 'delete from pos.finance_entries', 'truncate pos.finance_entries cascade', 'truncate pos.finance_audit', 'delete from pos.finance_audit', 'update pos.finance_attachments set file_name=\'x\''])
      await expect(db.query(sql)).rejects.toThrow(/append-only/);
  });

  it('refuses non-owners, bad signatures, stale deadlines and direct table access', async () => {
    const payload = JSON.stringify({ op: 'list' });
    const { createHmac } = await import('node:crypto');
    const call = (actor: string, deadline: number, p: string, key = KEY) => {
      const proof = createHmac('sha256', Buffer.from(key, 'hex')).update(['finance-v1', 'pos', 'paanagam', 'branch_valayapatty', actor, deadline, p].join(':')).digest('hex');
      return db.query("select pos.finance_command_v1($1,$2,$3,decode($4,'hex'))", [actor, String(deadline), p, proof]);
    };
    const soon = Math.floor(Date.now() / 1000) + 15;
    await expect(call(ownerId, soon, payload)).resolves.toBeTruthy();
    await expect(call(cashierId, soon, payload)).rejects.toThrow(/Owner access required/);
    await expect(call(randomUUID(), soon, payload)).rejects.toThrow(/Owner access required/);
    await expect(call(ownerId, soon, payload, 'cd'.repeat(32))).rejects.toThrow(/Invalid finance signature/);
    await expect(call(ownerId, soon - 60, payload)).rejects.toThrow(/Invalid finance signature/);
    await expect(call(ownerId, soon, JSON.stringify({ op: 'list', extra: 1 }), KEY)).resolves.toBeTruthy();
    for (const role of ['paanagam_pos_runtime', 'anon', 'authenticated', 'service_role']) {
      await db.query(`set role ${role}`);
      try {
        await expect(db.query('select * from pos.finance_entries')).rejects.toThrow(/permission denied/);
        await expect(db.query('insert into pos.finance_entries(kind) values (\'ENTRY\')')).rejects.toThrow(/permission denied/);
      } finally { await db.query('reset role'); }
    }
    const grants = await db.query("select has_function_privilege('paanagam_pos_runtime','pos.finance_command_v1(uuid,bigint,text,bytea)','EXECUTE') as runtime, has_function_privilege('anon','pos.finance_command_v1(uuid,bigint,text,bytea)','EXECUTE') as anon");
    expect(grants.rows[0]).toEqual({ runtime: true, anon: false });
    const rls = await db.query("select relname, relrowsecurity from pg_class where relname in ('finance_entries','finance_attachments','finance_audit') order by 1");
    expect(rls.rows.every((r: any) => r.relrowsecurity)).toBe(true);
  });

  it('rejects invalid rows at the database even if the application layer is bypassed', async () => {
    const bypass = (e: object) => {
      const payload = JSON.stringify({ op: 'create', entry: e });
      return financeCommand(query, access, 'create', e as any).catch(() => null).then(async () => {
        const { createHmac } = await import('node:crypto'); const d = Math.floor(Date.now() / 1000) + 15;
        const proof = createHmac('sha256', Buffer.from(KEY, 'hex')).update(['finance-v1', 'pos', 'paanagam', 'branch_valayapatty', ownerId, d, payload].join(':')).digest('hex');
        return db.query("select pos.finance_command_v1($1,$2,$3,decode($4,'hex'))", [ownerId, String(d), payload, proof]);
      });
    };
    const good = parseEntryInput(entry({ payee: 'Direct', description: 'x', amountPaise: 123 }), today);
    for (const bad of [{ ...good, amountPaise: -1 }, { ...good, amountPaise: 0 }, { ...good, paymentMethod: 'CARD' }, { ...good, entryType: 'SALE' },
      { ...good, entryType: 'PETTY_CASH', category: 'OTHER', paymentMethod: 'UPI' }, { ...good, category: 'FOOD' }, { ...good, occurredOn: '2999-01-01' }, { ...good, idempotencyKey: randomUUID(), payee: '' }])
      await expect(bypass(bad)).rejects.toThrow();
  });
});
