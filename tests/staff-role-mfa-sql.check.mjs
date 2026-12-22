import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const read=name=>readFileSync(new URL('../supabase-runtime/'+name,import.meta.url),'utf8').replace(/\r\n/g,'\n');
const fn=sql=>/create or replace function pos\.staff_broker_v1[\s\S]*?\nend \$\$;\n/.exec(sql)?.[0];
test('upgrade script is re-runnable and identical to the base broker definition',()=>{
 const base=read('staff.sql'),upgrade=read('staff_role_mfa_upgrade.sql');
 assert.ok(fn(base),'base uses create or replace');
 assert.equal(fn(upgrade),fn(base));
 assert.doesNotMatch(upgrade,/create function/i);
 assert.match(upgrade,/revoke all on function pos\.staff_broker_v1[\s\S]*grant execute[\s\S]*paanagam_pos_runtime/);
});
test('only BRANCH_MANAGER lookup demands MFA; cashier and inventory do not',()=>{
 const body=fn(read('staff_role_mfa_upgrade.sql'));
 const mfaRoleChecks=[...body.matchAll(/role='([A-Z_]+)'[^;\n]{0,40}not mfa/g)].map(m=>m[1]);
 assert.ok(mfaRoleChecks.length>0);
 assert.ok(mfaRoleChecks.every(r=>r==='BRANCH_MANAGER'));
 assert.match(body,/if not mfa or pos\.verify_opening_owner[\s\S]*'OWNER'[\s\S]*Owner required/);
});
test('resolver migration drops INVENTORY_MANAGER from the aal2 list, keeps owner/manager, and is guarded and idempotent',()=>{
 const sql=read('staff_role_mfa_upgrade.sql');
 const list=/create or replace function pos\.resolve_active_membership[\s\S]*?m\.role not in \(([^)]*)\)/.exec(sql)?.[1]??'';
 assert.ok(list.includes("'OWNER'")&&list.includes("'BRANCH_MANAGER'"));
 for(const role of ['CASHIER','INVENTORY_MANAGER'])assert.ok(!list.includes("'"+role+"'"),role+' must not require MFA');
 assert.match(sql,/raise exception 'pos\.resolve_active_membership differs from the reviewed ledger definition/);
 assert.doesNotMatch(sql,/create function/i);
 assert.match(sql,/revoke all on function pos\.resolve_active_membership[\s\S]*from public,anon,authenticated,service_role/);
});
