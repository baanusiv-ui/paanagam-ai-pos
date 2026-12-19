-- Proposal for disposable acceptance databases only. Never run against the live outlet.
begin;
create table pos.desktop_ack(organization_id text,outlet_id text,device uuid,id uuid,proof text not null,
 primary key(organization_id,outlet_id,device,id));
create table pos.desktop_verified_upi(organization_id text,outlet_id text,tx text,amount bigint check(amount>0),reference text not null,
 primary key(organization_id,outlet_id,tx),unique(organization_id,outlet_id,reference));
create table pos.desktop_revision(organization_id text,outlet_id text,collection_path text,document_id text,
 revision bigint generated always as identity unique, primary key(organization_id,outlet_id,collection_path,document_id));
create function pos.desktop_track() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.organization_id='paanagam' and new.outlet_id='branch_valayapatty' then
  perform pg_advisory_xact_lock(hashtextextended('desktop:branch_valayapatty',0));
  insert into pos.desktop_revision(organization_id,outlet_id,collection_path,document_id)
  values(new.organization_id,new.outlet_id,new.collection_path,new.document_id)
  on conflict(organization_id,outlet_id,collection_path,document_id) do update set revision=default;
 end if;
 return new;
end $$;
revoke all on function pos.desktop_track() from public;
create trigger desktop_change after insert or update on pos.checkout_candidate_documents for each row execute function pos.desktop_track();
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
commit;

