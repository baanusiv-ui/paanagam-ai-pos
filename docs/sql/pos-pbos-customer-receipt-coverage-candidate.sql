-- Proposal only; validate in isolated PostgreSQL, review scope and approve before any live DDL.
-- The existing POS/PBOS exchange remains authoritative for aggregates. No contacts or message content.
begin;
create table pos_pbos_exchange.customer_receipt_coverage_daily(
 organization_id text not null,outlet_id text not null,business_day date not null,revision integer not null check(revision>0),
 gross_verified_bills integer not null check(gross_verified_bills between 0 and 1000),
 receipt_consented_bills integer not null check(receipt_consented_bills>=0),
 unidentified_bills integer not null check(unidentified_bills>=0),
 distinct_consented_contacts integer not null check(distinct_consented_contacts between 0 and receipt_consented_bills),
 check(receipt_consented_bills+unidentified_bills=gross_verified_bills),
 primary key(organization_id,outlet_id,business_day,revision),
 foreign key(organization_id,outlet_id,business_day,revision) references pos_pbos_exchange.candidate_snapshots(organization_id,outlet_id,business_day,revision)
);
alter table pos_pbos_exchange.customer_receipt_coverage_daily enable row level security;
alter table pos_pbos_exchange.customer_receipt_coverage_daily force row level security;
revoke all on pos_pbos_exchange.customer_receipt_coverage_daily from public,anon,authenticated,service_role;
grant select on pos_pbos_exchange.customer_receipt_coverage_daily to paanagam_pos_runtime,paanagam_pbos_runtime;
grant insert(organization_id,outlet_id,business_day,revision,gross_verified_bills,receipt_consented_bills,unidentified_bills,distinct_consented_contacts) on pos_pbos_exchange.customer_receipt_coverage_daily to paanagam_pos_runtime;
create policy pos_receipt_coverage_read on pos_pbos_exchange.customer_receipt_coverage_daily for select to paanagam_pos_runtime,paanagam_pbos_runtime using(organization_id='paanagam' and outlet_id='branch_valayapatty');
create policy pos_receipt_coverage_publish on pos_pbos_exchange.customer_receipt_coverage_daily for insert to paanagam_pos_runtime with check(organization_id='paanagam' and outlet_id='branch_valayapatty' and business_day<=(now() at time zone 'Asia/Kolkata')::date);
commit;
