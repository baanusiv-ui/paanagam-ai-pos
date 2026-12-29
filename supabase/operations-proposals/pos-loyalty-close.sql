-- Review only. POS-private source, deliberately empty. No runtime writer.
begin;
create table pos.loyalty_close_evidence (
 organization_id text not null, outlet_id text not null, business_day date not null,
 source_revision integer not null check(source_revision>0),
 evidence jsonb not null check(jsonb_typeof(evidence)='object'),
 prepared_by uuid not null, verified_by uuid not null check(verified_by<>prepared_by),
 verified_at timestamptz not null check(business_day<(verified_at at time zone 'Asia/Kolkata')::date),
 primary key(organization_id,outlet_id,business_day,source_revision)
);
alter table pos.loyalty_close_evidence enable row level security;
alter table pos.loyalty_close_evidence force row level security;
revoke all on pos.loyalty_close_evidence from public,anon,authenticated,service_role,paanagam_pbos_runtime,paanagam_pos_runtime;
grant select on pos.loyalty_close_evidence to paanagam_pos_runtime;
create policy pos_verified_close on pos.loyalty_close_evidence for select to paanagam_pos_runtime
 using (organization_id='paanagam' and outlet_id='branch_valayapatty' and verified_at<=now());
commit;
