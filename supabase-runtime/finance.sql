-- Owner Investments & Expenses ledger (POS schema). Idempotent; apply once with a privileged migration role.
-- No seed rows: every balance starts at zero until real transactions are entered.
-- Append-only: rows are never updated or deleted; corrections are audited REVERSAL rows.
-- RLS is enabled with deny-all policies; the runtime role has no table privileges, only EXECUTE on the signed function.
begin;

create table if not exists pos.finance_entries(
 id uuid primary key default gen_random_uuid(),
 seq bigint generated always as identity,
 organization_id text not null default 'paanagam' check (organization_id='paanagam'),
 outlet_id text not null default 'branch_valayapatty' check (outlet_id='branch_valayapatty'),
 kind text not null check (kind in ('ENTRY','REVERSAL')),
 entry_type text not null check (entry_type in ('OWNER_CAPITAL','ADDITIONAL_CAPITAL','EQUIPMENT','PRE_OPENING','DAILY','PETTY_CASH')),
 category text not null check (category ~ '^[A-Z_]{2,40}$'),
 direction text not null check (direction in ('IN','OUT')),
 amount_paise bigint not null check (amount_paise between 1 and 1000000000),
 payment_method text not null check (payment_method in ('CASH','UPI','BANK')),
 occurred_on date not null check (occurred_on >= date '2020-01-01'),
 payee text not null default '' check (length(payee) <= 120),
 supplier_phone text not null default '' check (length(supplier_phone) <= 15),
 supplier_gstin text not null default '' check (length(supplier_gstin) <= 15),
 invoice_ref text not null default '' check (length(invoice_ref) <= 64),
 description text not null default '' check (length(description) <= 300),
 reverses_id uuid references pos.finance_entries(id),
 reason text not null default '' check (length(reason) <= 300),
 attachment_name text not null default '' check (length(attachment_name) <= 120),
 idempotency_key uuid not null unique,
 fingerprint text not null,
 created_by uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 check ((entry_type in ('OWNER_CAPITAL','ADDITIONAL_CAPITAL')) = (direction='IN')),
 check (entry_type <> 'PETTY_CASH' or payment_method='CASH'),
 check ((kind='REVERSAL') = (reverses_id is not null)),
 check (kind <> 'REVERSAL' or length(reason) >= 5)
);
-- Only explicit cash drawer capital is linked. Never infer from date or amount.
alter table pos.finance_entries add column if not exists drawer_shift_id uuid;
create index if not exists finance_entries_drawer_shift on pos.finance_entries(drawer_shift_id) where drawer_shift_id is not null;
create unique index if not exists finance_entries_one_reversal on pos.finance_entries(reverses_id) where reverses_id is not null;
create index if not exists finance_entries_fingerprint on pos.finance_entries(fingerprint);
create index if not exists finance_entries_invoice on pos.finance_entries(lower(payee), lower(invoice_ref)) where invoice_ref <> '';
create index if not exists finance_entries_date on pos.finance_entries(occurred_on);

create table if not exists pos.finance_attachments(
 id uuid primary key default gen_random_uuid(),
 entry_id uuid not null unique references pos.finance_entries(id),
 file_name text not null check (length(file_name) <= 120),
 mime_type text not null check (mime_type in ('image/jpeg','image/png','image/webp','application/pdf')),
 byte_size integer not null check (byte_size between 16 and 1500000),
 sha256 text not null,
 content bytea not null,
 created_by uuid not null,
 created_at timestamptz not null default clock_timestamp()
);

create table if not exists pos.finance_audit(
 id bigint generated always as identity primary key,
 at timestamptz not null default clock_timestamp(),
 actor uuid not null,
 action text not null check (action in ('CREATE','REVERSE')),
 entry_id uuid not null references pos.finance_entries(id),
 detail jsonb not null default '{}'::jsonb
);

create or replace function pos.finance_immutable() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Finance records are append-only'; end $$;
do $$
declare t text;
begin
 foreach t in array array['finance_entries','finance_attachments','finance_audit'] loop
  execute format('drop trigger if exists %I on pos.%I', t||'_no_change', t);
  execute format('create trigger %I before update or delete on pos.%I for each row execute function pos.finance_immutable()', t||'_no_change', t);
  execute format('drop trigger if exists %I on pos.%I', t||'_no_truncate', t);
  execute format('create trigger %I before truncate on pos.%I for each statement execute function pos.finance_immutable()', t||'_no_truncate', t);
  execute format('alter table pos.%I enable row level security', t);
  execute format('drop policy if exists %I on pos.%I', t||'_deny_direct', t);
  execute format('create policy %I on pos.%I for all to anon, authenticated using (false) with check (false)', t||'_deny_direct', t);
  execute format('revoke all on table pos.%I from public, anon, authenticated, service_role', t);
 end loop;
end $$;

create or replace function pos.finance_command_v1(p_actor uuid, p_deadline bigint, p_payload text, p_proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 v_outlet constant text := 'branch_valayapatty';
 v_org constant text := 'paanagam';
 v_expected bytea;
 v_stamp bigint := floor(extract(epoch from clock_timestamp()));
 v_cmd jsonb := p_payload::jsonb;
 v_op text := v_cmd->>'op';
 v_e jsonb;
 v_a jsonb;
 v_n bigint;
 v_type text; v_cat text; v_dir text; v_method text; v_payee text; v_descr text; v_invoice text; v_fp text;
 v_amount bigint; v_day date; v_new_id uuid; v_new_seq bigint; v_blob bytea;
 v_shift_id uuid; v_shift jsonb; v_drawer_total bigint; v_updated integer;
 v_orig pos.finance_entries;
 v_hit pos.finance_entries;
begin
 select extensions.hmac(convert_to('finance-v1:pos:paanagam:branch_valayapatty:'||p_actor||':'||p_deadline||':'||p_payload,'UTF8'),material,'sha256')
 into v_expected from pos.owner_broker_key where singleton;
 if p_proof is null or v_expected is null or sha256(v_expected)<>sha256(p_proof) or p_deadline<=v_stamp or p_deadline>v_stamp+30 then
  raise exception 'Invalid finance signature';
 end if;
 if not exists(select from pos.auth_memberships m where m.user_id=p_actor and m.organization_id=v_org and m.outlet_id=v_outlet
   and m.status='active' and m.role='OWNER' for share) then
  raise exception 'Owner access required';
 end if;

 if v_op='list' then
  select count(*) into v_n from pos.finance_entries;
  if v_n>20000 then raise exception 'LEDGER_TOO_LARGE'; end if;
  return jsonb_build_object('rows',coalesce((select jsonb_agg(jsonb_build_object('id',f.id,'seq',f.seq,'kind',f.kind,'entryType',f.entry_type,
   'category',f.category,'direction',f.direction,'amountPaise',f.amount_paise,'paymentMethod',f.payment_method,'occurredOn',f.occurred_on,
   'payee',f.payee,'supplierPhone',f.supplier_phone,'supplierGstin',f.supplier_gstin,'invoiceRef',f.invoice_ref,'description',f.description,
   'drawerShiftId',f.drawer_shift_id,'reversesId',f.reverses_id,'reason',f.reason,'attachmentName',f.attachment_name,'createdBy',f.created_by,'createdAt',f.created_at) order by f.seq)
   from pos.finance_entries f),'[]'::jsonb));
 elsif v_op='audit' then
  return jsonb_build_object('rows',coalesce((select jsonb_agg(s.x order by s.id desc) from (
   select u.id, jsonb_build_object('id',u.id,'at',u.at,'actor',u.actor,'action',u.action,'entryId',u.entry_id,'detail',u.detail) x
   from pos.finance_audit u order by u.id desc limit 2000) s),'[]'::jsonb));
 elsif v_op='attachment' then
  select jsonb_build_object('name',t.file_name,'mime',t.mime_type,'base64',translate(encode(t.content,'base64'),E'\n','')) into v_a
   from pos.finance_attachments t where t.entry_id=(v_cmd->>'entryId')::uuid;
  if v_a is null then raise exception 'ATTACHMENT_NOT_FOUND'; end if;
  return v_a;
 end if;

 perform pg_advisory_xact_lock(hashtext('pos.finance_ledger'));

 if v_op in ('create','createDrawerCapital') then
  v_e:=v_cmd->'entry';
  v_type:=v_e->>'entryType'; v_cat:=v_e->>'category'; v_method:=v_e->>'paymentMethod'; v_payee:=coalesce(v_e->>'payee','');
  v_descr:=coalesce(v_e->>'description',''); v_invoice:=coalesce(v_e->>'invoiceRef',''); v_amount:=(v_e->>'amountPaise')::bigint; v_day:=(v_e->>'occurredOn')::date;
  if v_type is null or v_type not in ('OWNER_CAPITAL','ADDITIONAL_CAPITAL','EQUIPMENT','PRE_OPENING','DAILY','PETTY_CASH') then raise exception 'Invalid type'; end if;
  if v_type in ('PRE_OPENING','DAILY','PETTY_CASH') then
   if v_cat is null or not (v_cat = any(array[
    'RAW_MATERIALS','SALARIES','RENT','ELECTRICITY','WATER','GAS','MARKETING','DELIVERY_COMMISSION',
    'GATEWAY_CHARGES','REPAIRS','HOUSEKEEPING','LICENCES','TRANSPORT','ADMIN','OTHER',
    'LABOUR_CHARGES','INTERIOR_WORK','CIVIL_WORK','ELECTRICAL_WORK','PLUMBING','CARPENTRY',
    'PAINTING','FURNITURE_AND_FIXTURES','EQUIPMENT_AND_MACHINERY','SIGNBOARD_AND_BRANDING',
    'TRANSPORTATION','INSTALLATION_CHARGES','PRE_OPERATIVE_EXPENSES','MAINTENANCE','MISCELLANEOUS'
   ])) then
    raise exception 'Invalid category';
   end if;
  elsif v_cat is distinct from v_type then raise exception 'Invalid category'; end if;
  v_dir:=case when v_type in ('OWNER_CAPITAL','ADDITIONAL_CAPITAL') then 'IN' else 'OUT' end;
  if v_day>(clock_timestamp() at time zone 'Asia/Kolkata')::date then raise exception 'Future dated entry'; end if;
  if v_dir='OUT' and (v_payee='' or v_descr='') then raise exception 'Supplier and description required'; end if;

  select * into v_hit from pos.finance_entries x where x.idempotency_key=(v_e->>'idempotencyKey')::uuid;
  if v_op='createDrawerCapital' then
   v_shift_id:=(v_e->>'drawerShiftId')::uuid;
   if v_shift_id is null or v_type not in ('OWNER_CAPITAL','ADDITIONAL_CAPITAL') or v_method is distinct from 'CASH'
     or v_invoice='' or v_descr='' or v_payee='' or coalesce((v_e->>'confirmDuplicate')::boolean,false)
   then raise exception 'INVALID_DRAWER_CAPITAL'; end if;
  end if;
  if found then
   if (v_shift_id is not null or v_hit.drawer_shift_id is not null) and (v_hit.kind<>'ENTRY' or v_hit.drawer_shift_id is distinct from v_shift_id or v_hit.amount_paise is distinct from v_amount
     or v_hit.entry_type is distinct from v_type or v_hit.payment_method is distinct from v_method
     or v_hit.occurred_on is distinct from v_day or v_hit.invoice_ref is distinct from v_invoice
     or v_hit.payee is distinct from v_payee or v_hit.description is distinct from v_descr)
   then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
   return jsonb_build_object('id',v_hit.id,'seq',v_hit.seq,'deduplicated',true);
  end if;
  if v_shift_id is not null then
   -- Lock the same shift row that serializable checkout/close updates.
   select body into v_shift from pos.checkout_candidate_documents where organization_id=v_org and outlet_id=v_outlet
     and collection_path='shifts' and document_id=v_shift_id::text for update;
   if not found or v_shift->>'status' is distinct from 'OPEN' or v_shift->>'branchId' is distinct from v_outlet
     or v_shift->>'id' is distinct from v_shift_id::text or v_shift->>'openedAt' is null
     or v_shift->>'deviceId' is distinct from 'express'
     or v_day<((v_shift->>'openedAt')::timestamptz at time zone 'Asia/Kolkata')::date
   then raise exception 'DRAWER_SHIFT_NOT_OPEN'; end if;
   if (select count(*) from pos.checkout_candidate_documents where organization_id=v_org and outlet_id=v_outlet
       and collection_path='shifts' and body->>'status' in ('OPEN','REOPENED'))<>1
   then raise exception 'DRAWER_SHIFT_NOT_OPEN'; end if;
   select coalesce(sum(case when kind='ENTRY' then amount_paise else -amount_paise end),0)
     into v_drawer_total from pos.finance_entries where drawer_shift_id=v_shift_id;
   if coalesce((v_shift->>'drawerCapitalPaise')::bigint,0)<>v_drawer_total then raise exception 'DRAWER_LEDGER_MISMATCH'; end if;
   -- Reference is stable across retries and independent of a changed payee.
   if exists(select from pos.finance_entries where kind='ENTRY' and lower(invoice_ref)=lower(v_invoice))
   then raise exception 'DUPLICATE_INVOICE'; end if;
   if v_drawer_total+v_amount>100000000 then raise exception 'INVALID_DRAWER_CAPITAL'; end if;
  end if;

  if v_invoice<>'' and exists(select from pos.finance_entries x where x.kind='ENTRY' and lower(x.payee)=lower(v_payee)
    and lower(x.invoice_ref)=lower(v_invoice) and not exists(select from pos.finance_entries r where r.reverses_id=x.id)) then
   raise exception 'DUPLICATE_INVOICE';
  end if;
  v_fp:=encode(sha256(convert_to(concat_ws('|',v_day::text,v_type,v_cat,v_amount::text,v_method,lower(v_payee),lower(v_descr)),'UTF8')),'hex');
  if coalesce((v_e->>'confirmDuplicate')::boolean,false) is not true and exists(select from pos.finance_entries x where x.kind='ENTRY'
    and x.fingerprint=v_fp and not exists(select from pos.finance_entries r where r.reverses_id=x.id)) then
   raise exception 'DUPLICATE_ENTRY';
  end if;

  insert into pos.finance_entries(kind,entry_type,category,direction,amount_paise,payment_method,occurred_on,payee,supplier_phone,
   supplier_gstin,invoice_ref,description,attachment_name,idempotency_key,fingerprint,created_by,drawer_shift_id)
  values('ENTRY',v_type,v_cat,v_dir,v_amount,v_method,v_day,v_payee,coalesce(v_e->>'supplierPhone',''),coalesce(v_e->>'supplierGstin',''),v_invoice,v_descr,
   coalesce(v_e->'attachment'->>'name',''),(v_e->>'idempotencyKey')::uuid,v_fp,p_actor,v_shift_id)
  returning id,seq into v_new_id,v_new_seq;

  if v_shift_id is not null then
   update pos.checkout_candidate_documents set body=jsonb_set(body,'{drawerCapitalPaise}',to_jsonb(v_drawer_total+v_amount)),updated_at=now()
    where organization_id=v_org and outlet_id=v_outlet and collection_path='shifts' and document_id=v_shift_id::text;
   get diagnostics v_updated=row_count;
   if v_updated<>1 then raise exception 'DRAWER_SHIFT_NOT_OPEN'; end if;
  end if;
  if v_e->'attachment' is not null and jsonb_typeof(v_e->'attachment')='object' then
   v_blob:=decode(v_e->'attachment'->>'base64','base64');
   insert into pos.finance_attachments(entry_id,file_name,mime_type,byte_size,sha256,content,created_by)
   values(v_new_id,v_e->'attachment'->>'name',v_e->'attachment'->>'mime',length(v_blob),encode(sha256(v_blob),'hex'),v_blob,p_actor);
  end if;
  insert into pos.finance_audit(actor,action,entry_id,detail)
  values(p_actor,'CREATE',v_new_id,jsonb_build_object('entryType',v_type,'category',v_cat,'amountPaise',v_amount,'paymentMethod',v_method,
   'drawerShiftId',v_shift_id,'occurredOn',v_day,'payee',v_payee,'invoiceRef',v_invoice,'hasAttachment',v_blob is not null,'duplicateConfirmed',coalesce((v_e->>'confirmDuplicate')::boolean,false)));
  return jsonb_build_object('id',v_new_id,'seq',v_new_seq,'deduplicated',false);

 elsif v_op='reverse' then
  select * into v_hit from pos.finance_entries x where x.idempotency_key=(v_cmd->>'idempotencyKey')::uuid;
  if found then
   if v_hit.kind<>'REVERSAL' or v_hit.reverses_id is distinct from (v_cmd->>'entryId')::uuid
    or v_hit.reason is distinct from v_cmd->>'reason' then raise exception 'IDEMPOTENCY_CONFLICT'; end if;
   return jsonb_build_object('id',v_hit.id,'seq',v_hit.seq,'deduplicated',true);
  end if;
  select * into v_orig from pos.finance_entries x where x.id=(v_cmd->>'entryId')::uuid and x.kind='ENTRY';
  if not found then raise exception 'ENTRY_NOT_FOUND'; end if;
  if exists(select from pos.finance_entries r where r.reverses_id=v_orig.id) then raise exception 'ALREADY_REVERSED'; end if;
  if v_orig.drawer_shift_id is not null then
   select body into v_shift from pos.checkout_candidate_documents where organization_id=v_org and outlet_id=v_outlet
    and collection_path='shifts' and document_id=v_orig.drawer_shift_id::text for update;
   if not found or v_shift->>'status' is distinct from 'OPEN' or v_shift->>'branchId' is distinct from v_outlet
    then raise exception 'DRAWER_SHIFT_NOT_OPEN'; end if;
   select coalesce(sum(case when kind='ENTRY' then amount_paise else -amount_paise end),0)
     into v_drawer_total from pos.finance_entries where drawer_shift_id=v_orig.drawer_shift_id;
   if coalesce((v_shift->>'drawerCapitalPaise')::bigint,0)<>v_drawer_total or v_drawer_total<v_orig.amount_paise
    then raise exception 'DRAWER_LEDGER_MISMATCH'; end if;
   update pos.checkout_candidate_documents set body=jsonb_set(body,'{drawerCapitalPaise}',to_jsonb(v_drawer_total-v_orig.amount_paise)),updated_at=now()
    where organization_id=v_org and outlet_id=v_outlet and collection_path='shifts' and document_id=v_orig.drawer_shift_id::text;
   get diagnostics v_updated=row_count;
   if v_updated<>1 then raise exception 'DRAWER_SHIFT_NOT_OPEN'; end if;
  end if;
  insert into pos.finance_entries(kind,entry_type,category,direction,amount_paise,payment_method,occurred_on,payee,supplier_phone,
   supplier_gstin,invoice_ref,description,reverses_id,reason,idempotency_key,fingerprint,created_by,drawer_shift_id)
  values('REVERSAL',v_orig.entry_type,v_orig.category,v_orig.direction,v_orig.amount_paise,v_orig.payment_method,v_orig.occurred_on,v_orig.payee,
   v_orig.supplier_phone,v_orig.supplier_gstin,v_orig.invoice_ref,v_orig.description,v_orig.id,v_cmd->>'reason',(v_cmd->>'idempotencyKey')::uuid,
   'reversal:'||v_orig.id::text,p_actor,v_orig.drawer_shift_id)
  returning id,seq into v_new_id,v_new_seq;
  insert into pos.finance_audit(actor,action,entry_id,detail)
  values(p_actor,'REVERSE',v_new_id,jsonb_build_object('reversesId',v_orig.id,'reversesSeq',v_orig.seq,'amountPaise',v_orig.amount_paise,
   'drawerShiftId',v_orig.drawer_shift_id,'entryType',v_orig.entry_type,'reason',v_cmd->>'reason'));
  return jsonb_build_object('id',v_new_id,'seq',v_new_seq,'deduplicated',false);
 end if;
 raise exception 'Unsupported finance action';
end $$;
revoke all on function pos.finance_command_v1(uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos.finance_command_v1(uuid,bigint,text,bytea) to paanagam_pos_runtime;
revoke all on function pos.finance_immutable() from public,anon,authenticated,service_role;
commit;
