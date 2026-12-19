-- Proposal for disposable acceptance databases only. Never run against the live outlet.
begin;
create table pos.desktop_ack(organization_id text,outlet_id text,device uuid,id uuid,proof text not null,
 primary key(organization_id,outlet_id,device,id));
create table pos.desktop_verified_upi(organization_id text,outlet_id text,tx text,amount bigint check(amount>0),reference text not null,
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
grant select on pos.desktop_revision,pos.desktop_verified_upi to paanagam_pos_runtime;
grant select,insert on pos.desktop_ack to paanagam_pos_runtime;
create table pos.desktop_terminal(
 organization_id text,outlet_id text,device uuid not null,mode text not null check(mode in ('commercial','acceptance')),
 approved_by text not null,approved_at timestamptz not null default now(),revoked_at timestamptz,
 primary key(organization_id,outlet_id));
alter table pos.desktop_terminal enable row level security;
create policy desktop_terminal_scope on pos.desktop_terminal to paanagam_pos_runtime
 using(organization_id='paanagam' and outlet_id='branch_valayapatty');
grant select,insert(organization_id,outlet_id,device,mode,approved_by) on pos.desktop_terminal to paanagam_pos_runtime;
create table pos.desktop_delivery(
 organization_id text,outlet_id text,event uuid,kind text check(kind in ('menu','analytics')),
 due timestamptz default now(),attempts integer default 0,completed timestamptz,
 primary key(organization_id,outlet_id,event,kind),
 foreign key(organization_id,outlet_id) references pos.desktop_terminal(organization_id,outlet_id));
alter table pos.desktop_delivery enable row level security;
create policy desktop_delivery_scope on pos.desktop_delivery to paanagam_pos_runtime
 using(organization_id='paanagam' and outlet_id='branch_valayapatty');
grant select,insert(organization_id,outlet_id,event,kind),update(due,attempts,completed) on pos.desktop_delivery to paanagam_pos_runtime;
commit;
