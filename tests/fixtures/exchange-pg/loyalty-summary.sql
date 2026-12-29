-- Review only. Requires independent POS owner and production DDL approval.
create table pos_pbos_exchange.loyalty_daily(
 organization_id text not null,outlet_id text not null,business_day date not null,
 revision integer not null check(revision>0),
 members integer not null check(members>=0),redemptions integer not null check(redemptions>=0),
 customers integer not null check(customers>=0),returning_customers integer not null check(returning_customers between 0 and customers),
 primary key(organization_id,outlet_id,business_day,revision)
);
alter table pos_pbos_exchange.loyalty_daily enable row level security;
alter table pos_pbos_exchange.loyalty_daily force row level security;
revoke all on pos_pbos_exchange.loyalty_daily from public,anon,authenticated,service_role;
grant select on pos_pbos_exchange.loyalty_daily to paanagam_pos_runtime,paanagam_pbos_runtime;
grant insert on pos_pbos_exchange.loyalty_daily to paanagam_pos_runtime;
create policy loyalty_read on pos_pbos_exchange.loyalty_daily for select to paanagam_pos_runtime,paanagam_pbos_runtime
 using(organization_id='paanagam' and outlet_id='branch_valayapatty');
create policy loyalty_publish on pos_pbos_exchange.loyalty_daily for insert to paanagam_pos_runtime
 with check(organization_id='paanagam' and outlet_id='branch_valayapatty' and business_day<(now() at time zone 'Asia/Kolkata')::date);
