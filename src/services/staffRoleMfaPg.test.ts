// Real PostgreSQL verification of supabase-runtime/staff_role_mfa_upgrade.sql. Disposable loopback database only; synthetic data.
// Run: POS_STAFF_MFA_PG_TEST=1 POS_STAFF_MFA_PG_URL=postgres://user:pw@127.0.0.1:5432/postgres npx vitest run src/services/staffRoleMfaPg.test.ts
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const enabled = process.env.POS_STAFF_MFA_PG_TEST === '1' && /^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost)[:/]/.test(process.env.POS_STAFF_MFA_PG_URL ?? '');
const require = createRequire(import.meta.url);
const org = 'paanagam', outlet = 'branch_valayapatty';
const ROLES = ['OWNER', 'BRANCH_MANAGER', 'CASHIER', 'INVENTORY_MANAGER'] as const;

describe.skipIf(!enabled)('staff_role_mfa_upgrade.sql on PostgreSQL', () => {
  let admin: any, db: any;
  const dbName = 'staff_mfa_ci_' + randomUUID().replace(/-/g, '').slice(0, 12);
  const migration = readFileSync('supabase-runtime/staff_role_mfa_upgrade.sql', 'utf8');
  const users = new Map<string, { uid: string; aal1: string; aal2: string }>();

  const resolve = async (role: string, aal: 'aal1' | 'aal2') => {
    const u = users.get(role)!;
    const r = await db.query('select pos.resolve_active_membership($1::uuid,$2::uuid,$3,$4,$5) as role', [u.uid, aal === 'aal1' ? u.aal1 : u.aal2, org, outlet, aal]);
    return r.rows[0].role as string | null;
  };

  beforeAll(async () => {
    const { Client } = require('../../supabase-runtime/node_modules/pg');
    admin = new Client({ connectionString: process.env.POS_STAFF_MFA_PG_URL });
    await admin.connect();
    await admin.query(`create database ${dbName}`);
    const url = new URL(process.env.POS_STAFF_MFA_PG_URL!); url.pathname = '/' + dbName;
    db = new Client({ connectionString: url.toString() });
    await db.connect();
    for (const r of ['anon', 'authenticated', 'service_role', 'paanagam_pos_runtime'])
      await admin.query(`do $$ begin if not exists(select from pg_roles where rolname='${r}') then create role ${r} nologin; end if; end $$`);
    await db.query(`create schema auth; create schema pos;
      create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, deleted_at timestamptz, is_anonymous boolean not null default false, banned_until timestamptz);
      create table auth.sessions(id uuid primary key, user_id uuid, not_after timestamptz, aal text, factor_id uuid);
      create table auth.mfa_factors(id uuid primary key, user_id uuid, factor_type text, status text);
      create table pos.auth_memberships(user_id uuid, organization_id text, outlet_id text, status text, role text, primary key(user_id,organization_id,outlet_id));
      create table pos.staff_invitations(invitation_id uuid primary key);`);
    for (const role of ROLES) {
      const uid = randomUUID(), aal1 = randomUUID(), aal2 = randomUUID(), factor = randomUUID();
      users.set(role, { uid, aal1, aal2 });
      await db.query(`insert into auth.users values ($1,$2,now(),null,false,null)`, [uid, role.toLowerCase() + '@example.invalid']);
      await db.query(`insert into pos.auth_memberships values ($1,$2,$3,'active',$4)`, [uid, org, outlet, role]);
      await db.query(`insert into auth.sessions values ($1,$2,null,'aal1',null)`, [aal1, uid]);
      await db.query(`insert into auth.mfa_factors values ($1,$2,'totp','verified')`, [factor, uid]);
      await db.query(`insert into auth.sessions values ($1,$2,null,'aal2',$3)`, [aal2, uid, factor]);
    }
    await db.query(readFileSync('tests/fixtures/staff-mfa/pos_resolve_active_membership_before.sql', 'utf8'));
  });
  afterAll(async () => {
    await db?.end();
    await admin?.query(`drop database if exists ${dbName}`);
    await admin?.end();
  });

  it('reproduces the defect: before the upgrade inventory staff are denied at aal1', async () => {
    expect(await resolve('CASHIER', 'aal1')).toBe('CASHIER');
    expect(await resolve('INVENTORY_MANAGER', 'aal1')).toBeNull();
  });

  it('applies idempotently and keeps MFA only for owner and manager', async () => {
    await db.query(migration);
    await db.query(migration);
    expect(await resolve('CASHIER', 'aal1')).toBe('CASHIER');
    expect(await resolve('INVENTORY_MANAGER', 'aal1')).toBe('INVENTORY_MANAGER');
    expect(await resolve('OWNER', 'aal1')).toBeNull();
    expect(await resolve('BRANCH_MANAGER', 'aal1')).toBeNull();
    for (const role of ROLES) expect(await resolve(role, 'aal2')).toBe(role);
  });

  it('still rejects revoked members, expired sessions and a forged aal2 claim on an aal1 session', async () => {
    const u = users.get('INVENTORY_MANAGER')!;
    await db.query(`update pos.auth_memberships set status='revoked' where user_id=$1`, [u.uid]);
    expect(await resolve('INVENTORY_MANAGER', 'aal1')).toBeNull();
    await db.query(`update pos.auth_memberships set status='active' where user_id=$1`, [u.uid]);
    await db.query(`update auth.sessions set not_after=now()-interval '1 minute' where id=$1`, [u.aal1]);
    expect(await resolve('INVENTORY_MANAGER', 'aal1')).toBeNull();
    await db.query(`update auth.sessions set not_after=null where id=$1`, [u.aal1]);
    const m = users.get('BRANCH_MANAGER')!;
    const forged = await db.query('select pos.resolve_active_membership($1::uuid,$2::uuid,$3,$4,$5) as role', [m.uid, m.aal1, org, outlet, 'aal2']);
    expect(forged.rows[0].role).toBeNull();
  });

  it('creates the staff broker with runtime-only execute and no public access', async () => {
    const r = await db.query(`select has_function_privilege('paanagam_pos_runtime','pos.staff_broker_v1(uuid,uuid,bigint,text,bytea,bytea)','execute') as runtime,
      has_function_privilege('anon','pos.staff_broker_v1(uuid,uuid,bigint,text,bytea,bytea)','execute') as anon,
      has_function_privilege('authenticated','pos.staff_broker_v1(uuid,uuid,bigint,text,bytea,bytea)','execute') as authed,
      has_function_privilege('anon','pos.resolve_active_membership(uuid,uuid,text,text,text)','execute') as anon_resolver`);
    expect(r.rows[0]).toEqual({ runtime: true, anon: false, authed: false, anon_resolver: false });
  });

  it('limits owner setup to a live scoped AAL1 session and requires its verified TOTP at AAL2', async () => {
    const key = Buffer.alloc(32, 7);
    await db.query('create schema extensions; create extension pgcrypto with schema extensions; create table pos.owner_broker_key(singleton boolean, material bytea)');
    await db.query('insert into pos.owner_broker_key values(true,$1)', [key]);
    await db.query(readFileSync('supabase-runtime/owner_mfa_v1.sql','utf8'));
    const fn = 'pos.owner_mfa_v1(uuid,uuid,bigint,text,bytea)';
    for (const role of ['anon','authenticated','service_role','paanagam_pos_runtime']) {
      const result = await db.query("select has_function_privilege($1,$2,'execute') as ok",[role,fn]);
      expect(result.rows[0].ok).toBe(role==='paanagam_pos_runtime');
    }
    const owner = users.get('OWNER')!;
    const check = async (user=owner, aal='aal1', sid=aal==='aal1'?user.aal1:user.aal2, outletName=outlet) => {
      const deadline = Math.floor(Date.now()/1000)+20;
      const proof = createHmac('sha256',key).update(['owner-mfa-v1','pos',org,outletName,aal,user.uid,sid,deadline].join(':')).digest();
      const r = await db.query('select pos.owner_mfa_v1($1,$2,$3,$4,$5) as ok',[user.uid,sid,deadline,aal,proof]);
      return r.rows[0].ok;
    };
    expect(await check()).toBe(false);
    expect(await check(owner,'aal2')).toBe(true);
    expect(await check(owner,'aal2',owner.aal1)).toBe(false);
    await db.query("update auth.mfa_factors set status='unverified'");
    expect(await check()).toBe(true);
    expect(await check(owner,'aal2')).toBe(false);
    expect(await check(users.get('CASHIER'))).toBe(false);
    expect(await check(owner,'aal1',owner.aal1,'foreign')).toBe(false);
    await db.query("update pos.auth_memberships set outlet_id='foreign' where user_id=$1",[owner.uid]);
    expect(await check()).toBe(false);
    await db.query("update pos.auth_memberships set outlet_id=$1,status='revoked' where user_id=$2",[outlet,owner.uid]);
    expect(await check()).toBe(false);
    await db.query("update pos.auth_memberships set status='active' where user_id=$1",[owner.uid]);
    await db.query("update auth.sessions set not_after=now()-interval '1 minute' where id=$1",[owner.aal1]);
    expect(await check()).toBe(false);
    await db.query("update auth.mfa_factors set status='verified'");
    expect(await check(owner,'aal2')).toBe(true);
  });

  it('refuses to overwrite a resolver that drifted from the reviewed definition', async () => {
    await db.query(`create or replace function pos.resolve_active_membership(p_user_id uuid, p_session_id uuid, p_org text, p_outlet text, p_verified_aal text)
      returns text language sql stable as $f$ select 'OWNER'::text $f$`);
    await expect(db.query(migration)).rejects.toThrow(/differs from the reviewed ledger definition/);
  });
});
