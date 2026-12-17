begin;
-- Arbitrate simultaneous expense and direct purchase posts with a unique key.
create table if not exists pos.inventory_invoice_claims(
 organization_id text not null, outlet_id text not null, supplier text not null, invoice text not null,
 source text not null check(source in ('finance','inventory')),
 primary key(organization_id,outlet_id,supplier,invoice)
);
alter table pos.inventory_invoice_claims enable row level security;
revoke all on pos.inventory_invoice_claims from public,anon,authenticated,service_role,paanagam_pos_runtime;
create or replace function pos.claim_expense_invoice() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.kind='ENTRY' and new.direction='OUT' and new.invoice_ref<>'' then
  insert into pos.inventory_invoice_claims as c values(new.organization_id,new.outlet_id,
   regexp_replace(lower(new.payee),'[[:space:][:punct:]]','','g'),upper(trim(new.invoice_ref)),'finance')
  on conflict(organization_id,outlet_id,supplier,invoice) do update set source='finance' where c.source='finance';
  if not found then raise exception 'DUPLICATE_INVOICE'; end if;
 end if;
 return new;
end $$;
revoke all on function pos.claim_expense_invoice() from public,anon,authenticated,service_role,paanagam_pos_runtime;
create or replace trigger inventory_expense_guard before insert on pos.finance_entries
 for each row execute function pos.claim_expense_invoice();
create or replace function pos.inventory_import_v1(actor uuid, deadline bigint, payload text, proof bytea)
returns void language plpgsql security definer set search_path='' as $$
declare
 outlet constant text := 'branch_valayapatty';
 org constant text := 'paanagam';
 expected bytea;
 stamp bigint := floor(extract(epoch from clock_timestamp()));
 cmd jsonb := payload::jsonb;
 audit jsonb := cmd->'audit';
 item jsonb;
 doc jsonb;
 rev integer;
begin
 select extensions.hmac(convert_to('inventory-v1:branch_valayapatty:'||actor||':'||deadline||':'||payload,'UTF8'),material,'sha256')
 into strict expected from pos.owner_broker_key where singleton;
 if proof is null or expected is null or sha256(expected)<>sha256(proof) or deadline<=stamp or deadline>stamp+30
 or audit->>'uid' is distinct from actor::text or audit->>'branchId' is distinct from outlet then
  raise exception 'Invalid inventory signature';
 end if;
 perform 1 from pos.auth_memberships where user_id=actor and organization_id=org and outlet_id=outlet
 and status='active' and role='OWNER' for share;
 if not found then raise exception 'Inactive owner'; end if;
 perform 1 from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet
 and collection_path='posInventory' and document_id=outlet and body->>'state'='RECONCILED_READ_ONLY'
 and body->>'digest'=audit->>'before' for update;
 if not found then raise exception 'Refresh inventory'; end if;
 insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body)
 values(org,outlet,'posInventory/'||outlet||'/imports',audit->>'id',audit);
 for item in select value from jsonb_array_elements(audit->'invoices') loop
  if exists(select from pos.finance_entries f where f.organization_id=org and f.outlet_id=outlet and f.kind='ENTRY'
   and f.direction='OUT' and upper(trim(f.invoice_ref))=item->>'invoiceNumber'
   and regexp_replace(lower(f.payee),'[[:space:][:punct:]]','','g')=regexp_replace(lower(item->>'supplier'),'[[:space:][:punct:]]','','g')
   and not exists(select from pos.finance_entries r where r.reverses_id=f.id)) then
   raise exception 'DUPLICATE_INVOICE';
  end if;
  insert into pos.inventory_invoice_claims values(org,outlet,regexp_replace(lower(item->>'supplier'),'[[:space:][:punct:]]','','g'),item->>'invoiceNumber','inventory');
 end loop;
 for item in select value from jsonb_array_elements(cmd->'added') loop
  insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body)
  values(org,outlet,'ingredients',item->>'id',item);
 end loop;
 if jsonb_array_length(cmd->'suppliers')>0 then
  insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body)
  values(org,outlet,'posProcurement',outlet,'{"suppliers":[],"purchaseOrders":[],"revision":0}'::jsonb) on conflict do nothing;
  select body into strict doc from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet
   and collection_path='posProcurement' and document_id=outlet for update;
  rev:=coalesce((doc->>'revision')::integer,0);
  if rev is distinct from (cmd->>'revision')::integer then raise exception 'Refresh suppliers'; end if;
  doc:=jsonb_set(doc,'{suppliers}',coalesce(doc->'suppliers','[]'::jsonb)||(cmd->'suppliers'));
  update pos.checkout_candidate_documents set body=jsonb_set(doc,'{revision}',to_jsonb(rev+1)),updated_at=clock_timestamp()
   where organization_id=org and outlet_id=outlet and collection_path='posProcurement' and document_id=outlet;
 end if;
end $$;
revoke all on function pos.inventory_import_v1(uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos.inventory_import_v1(uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
