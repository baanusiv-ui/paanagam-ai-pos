-- Proposed POS ledger v1. Single application via the shared migration ledger only.
-- Additive. Existing document rows are read for the initial revision index only.
begin;
set local lock_timeout='3s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(hashtextextended('desktop:branch_valayapatty',0));
do $$ begin
 if to_regclass('pos.checkout_candidate_documents') is null or
    not exists(select 1 from pg_roles where rolname='paanagam_pos_runtime' and not rolbypassrls and not rolsuper and not rolcreaterole and not rolcreatedb and not rolreplication)
 then raise exception 'Missing reviewed POS dependencies'; end if;
end $$;
lock table pos.checkout_candidate_documents in share row exclusive mode;
create table pos.desktop_ack(organization_id text,outlet_id text,device uuid,id uuid,proof text not null check(proof ~ '^[a-f0-9]{64}$'), acknowledged_at timestamptz not null default now(),
 paytm_tx text, bank_ref text, upi_paise bigint, order_id uuid,
 check(num_nonnulls(paytm_tx,bank_ref,upi_paise,order_id)=0 or
 (num_nonnulls(paytm_tx,bank_ref,upi_paise,order_id)=4 and upi_paise>0)),
 unique(organization_id,outlet_id,paytm_tx),unique(organization_id,outlet_id,bank_ref),
 unique(organization_id,outlet_id,order_id),
 primary key(organization_id,outlet_id,device,id), unique(organization_id,outlet_id,id));
create table pos.desktop_orders(
 organization_id text,outlet_id text,order_id uuid,device uuid not null,staff text not null,
 amount bigint not null check(amount>0),cart text not null,created_at timestamptz not null default now(),
 state text not null default 'RESERVED' check(state in ('RESERVED','PENDING','FAILED','VERIFIED','PAID')),
 provider_tx text, bank_reference text,
 check((state in ('VERIFIED','PAID') and provider_tx is not null and bank_reference is not null)
    or (state not in ('VERIFIED','PAID') and provider_tx is null and bank_reference is null)),
 unique(organization_id,outlet_id,provider_tx),unique(organization_id,outlet_id,bank_reference),
 primary key(organization_id,outlet_id,order_id),
 unique(organization_id,outlet_id,order_id,device,amount));
alter table pos.desktop_orders enable row level security;
create policy desktop_orders_scope on pos.desktop_orders to paanagam_pos_runtime
 using(organization_id='paanagam' and outlet_id='branch_valayapatty');
revoke all on pos.desktop_orders from public,paanagam_pos_runtime;
grant select,insert(organization_id,outlet_id,order_id,device,staff,amount,cart),update(state,provider_tx,bank_reference) on pos.desktop_orders to paanagam_pos_runtime;
alter table pos.desktop_ack add foreign key(organization_id,outlet_id,order_id,device,upi_paise)
 references pos.desktop_orders(organization_id,outlet_id,order_id,device,amount);
create table pos.desktop_verified_upi(organization_id text,outlet_id text,tx text,amount bigint not null check(amount>0),reference text not null,
 primary key(organization_id,outlet_id,tx),unique(organization_id,outlet_id,reference));
create table pos.desktop_revision(organization_id text,outlet_id text,collection_path text,document_id text,
 removed boolean not null default false, revision bigint generated always as identity unique, primary key(organization_id,outlet_id,collection_path,document_id));
create function pos.desktop_track() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then
  if old.organization_id='paanagam' and old.outlet_id='branch_valayapatty' then
   perform pg_advisory_xact_lock(hashtextextended('desktop:branch_valayapatty',0));
   insert into pos.desktop_revision(organization_id,outlet_id,collection_path,document_id,removed)
   values(old.organization_id,old.outlet_id,old.collection_path,old.document_id,true)
   on conflict(organization_id,outlet_id,collection_path,document_id) do update set revision=default,removed=true;
  end if;
  return old;
 end if;
 if tg_op='UPDATE' and ((old.organization_id='paanagam' and old.outlet_id='branch_valayapatty') or (new.organization_id='paanagam' and new.outlet_id='branch_valayapatty')) and (old.organization_id,old.outlet_id,old.collection_path,old.document_id) is distinct from (new.organization_id,new.outlet_id,new.collection_path,new.document_id) then raise exception 'Document identity is immutable'; end if;
 if new.organization_id='paanagam' and new.outlet_id='branch_valayapatty' then
  perform pg_advisory_xact_lock(hashtextextended('desktop:branch_valayapatty',0));
  insert into pos.desktop_revision(organization_id,outlet_id,collection_path,document_id)
  values(new.organization_id,new.outlet_id,new.collection_path,new.document_id)
  on conflict(organization_id,outlet_id,collection_path,document_id) do update set revision=default,removed=false;
 end if;
 return new;
end $$;
revoke all on function pos.desktop_track() from public;
create trigger desktop_change after insert or update or delete on pos.checkout_candidate_documents for each row execute function pos.desktop_track();
insert into pos.desktop_revision(organization_id,outlet_id,collection_path,document_id)
 select organization_id,outlet_id,collection_path,document_id from pos.checkout_candidate_documents
 where organization_id='paanagam' and outlet_id='branch_valayapatty';
alter table pos.desktop_ack enable row level security;
alter table pos.desktop_verified_upi enable row level security;
alter table pos.desktop_revision enable row level security;
create policy desktop_ack_scope on pos.desktop_ack for all to paanagam_pos_runtime using(organization_id='paanagam' and outlet_id='branch_valayapatty');
create policy desktop_cursor_scope on pos.desktop_revision for select to paanagam_pos_runtime using(organization_id='paanagam' and outlet_id='branch_valayapatty');
create policy desktop_upi_scope on pos.desktop_verified_upi for select to paanagam_pos_runtime using(organization_id='paanagam' and outlet_id='branch_valayapatty');
revoke all on pos.desktop_revision,pos.desktop_verified_upi,pos.desktop_ack from paanagam_pos_runtime;
grant select on pos.desktop_revision,pos.desktop_verified_upi to paanagam_pos_runtime;
grant select,insert on pos.desktop_ack to paanagam_pos_runtime;
create table pos.desktop_terminal(
 organization_id text,outlet_id text,device uuid not null,mode text not null check(mode in ('commercial','acceptance')),
 approved_by text not null, lease_until timestamptz,approved_at timestamptz not null default now(),revoked_at timestamptz,
 primary key(organization_id,outlet_id));
alter table pos.desktop_terminal enable row level security;
create policy desktop_terminal_scope on pos.desktop_terminal to paanagam_pos_runtime
 using(organization_id='paanagam' and outlet_id='branch_valayapatty');
revoke all on pos.desktop_terminal from paanagam_pos_runtime;
grant select,insert(organization_id,outlet_id,device,mode,approved_by) on pos.desktop_terminal to paanagam_pos_runtime;
create table pos.desktop_delivery(
 organization_id text,outlet_id text,event uuid,business_day date not null,kind text check(kind in ('menu','analytics')),
 due timestamptz not null default now(),attempts integer not null default 0 check(attempts>=0),completed timestamptz,
 primary key(organization_id,outlet_id,event,kind),
 foreign key(organization_id,outlet_id,event) references pos.desktop_ack(organization_id,outlet_id,id),
 foreign key(organization_id,outlet_id) references pos.desktop_terminal(organization_id,outlet_id));
alter table pos.desktop_delivery enable row level security;
create policy desktop_delivery_scope on pos.desktop_delivery to paanagam_pos_runtime
 using(organization_id='paanagam' and outlet_id='branch_valayapatty');
revoke all on pos.desktop_delivery from paanagam_pos_runtime;
grant select,insert(organization_id,outlet_id,event,kind,business_day),update(due,attempts,completed) on pos.desktop_delivery to paanagam_pos_runtime;
create table pos.desktop_history(
 organization_id text not null,outlet_id text not null,device uuid not null,
 action text not null check(action in ('enroll','revoke','replace','lease')),
 staff text not null, at timestamptz not null default clock_timestamp(), expires timestamptz,
 evidence text, previous uuid, event_id uuid primary key,
 check(case when action='lease' then expires is not null and expires>at and expires<=at+interval '8 hours' else expires is null end),
 check(action not in ('replace','revoke') or nullif(btrim(evidence),'') is not null),
 check(action<>'replace' or (previous is not null and previous<>device)));
create unique index desktop_once on pos.desktop_history(device) where action in ('enroll','replace');
create index desktop_grants on pos.desktop_history(device,staff,expires) where action='lease';
create index desktop_pending on pos.desktop_delivery(due) where completed is null;
alter table pos.desktop_history enable row level security;
create policy desktop_history_scope on pos.desktop_history to paanagam_pos_runtime
 using(organization_id='paanagam' and outlet_id='branch_valayapatty');
-- Revoke default privileges, including any inherited project-wide API defaults.
revoke all on pos.desktop_orders,pos.desktop_ack,pos.desktop_verified_upi,pos.desktop_history,pos.desktop_delivery,pos.desktop_terminal,pos.desktop_revision from public;
do $$ declare r text; begin
 foreach r in array array['anon','authenticated','service_role','paanagam_pbos_runtime'] loop
  if exists(select 1 from pg_roles where rolname=r) then
   execute format('revoke all on pos.desktop_orders,pos.desktop_ack,pos.desktop_verified_upi,pos.desktop_history,pos.desktop_delivery,pos.desktop_terminal,pos.desktop_revision from %I',r);
  end if;
 end loop;
end $$;
revoke all on pos.desktop_history from paanagam_pos_runtime;
grant select,insert on pos.desktop_history to paanagam_pos_runtime;
grant update(device,approved_by,approved_at,revoked_at,lease_until) on pos.desktop_terminal to paanagam_pos_runtime;
do $$ begin
 if (select count(*) from pos.desktop_revision)<>(select count(*) from pos.checkout_candidate_documents
 where organization_id='paanagam' and outlet_id='branch_valayapatty')
 or has_table_privilege('paanagam_pos_runtime','pos.desktop_verified_upi','INSERT')
 or has_table_privilege('paanagam_pos_runtime','pos.desktop_ack','DELETE')
 or has_table_privilege('paanagam_pos_runtime','pos.desktop_history','UPDATE')
 then raise exception 'Unexpected desktop backfill or inherited privileges'; end if;
end $$;
commit;
