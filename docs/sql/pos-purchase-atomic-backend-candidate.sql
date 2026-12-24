-- DBA-reviewed backend-only purchase closure migration.
-- Do NOT apply to production before backup check and review.
-- Fixes:
--   1. Removes obsolete 299-second Google verification window in pos_google.confirm_purchase_v1
--      while preserving live binding expiry (verified_at <= stamp and expires_at > stamp).
--   2. Atomically writes lots, movements, journals, purchaseReceipts, and updated baseline manifest
--      inside SECURITY DEFINER so paanagam_pos_runtime requires NO direct INSERT/UPDATE on
--      pos.checkout_candidate_documents.
--   3. Normalizes duplicate invoice claim conflicts to DUPLICATE_INVOICE.
--   4. Preserves signed HMAC proof, active OWNER check, outlet isolation, audit trail,
--      FIFO costing, finance integration, and runtime-only EXECUTE grants.

begin;

create or replace function pos_google.confirm_purchase_v1(
  uid uuid,
  sid uuid,
  deadline bigint,
  payload text,
  proof bytea
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  org constant text := 'paanagam';
  outlet constant text := 'branch_valayapatty';
  stamp bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  ev jsonb;
  cmd jsonb;
  a jsonb;
  b pos_google.google_owner_bindings_v1%rowtype;
  legacy bytea;
  legacy_payload text;
  rec jsonb;
  recs jsonb;
begin
  if pos_google.google_owner_proof_private_v1(
    'google-purchase-v1:pos:paanagam:branch_valayapatty:' || uid || ':' || sid || ':' || deadline || ':' || payload,
    deadline,
    proof
  ) is not true then
    raise exception 'Invalid purchase proof';
  end if;

  ev := pos_google.google_owner_evidence_private_v1(uid, sid);
  select * into b
  from pos_google.google_owner_bindings_v1
  where session_id = sid
    and user_id = uid
    and google_subject = ev->>'googleSubject'
    and verified_at <= stamp
    and expires_at > stamp
  for share;

  if not found or ev is null or (ev->>'createdAt')::bigint > stamp then
    raise exception 'Verified Google owner session required';
  end if;

  cmd := payload::jsonb;
  a := cmd->'audit';
  if (
    a->>'method' = 'google_session'
    and a->>'uid' = uid::text
    and a->>'branchId' = outlet
    and a->>'previewDigest' ~ '^[0-9a-f]{64}$'
    and jsonb_array_length(a->'invoices') > 0
    and cmd->'added' = '[]'::jsonb
    and a->'added' = '[]'::jsonb
  ) is not true then
    raise exception 'Direct purchase only';
  end if;

  -- Immutable purchase verification evidence (throws on replay).
  insert into pos_google.purchase_evidence
  values (a->>'previewDigest', a->>'id', uid, sid, b.google_subject, b.verified_at, stamp, a);

  -- Delegate master/supplier/invoice-claim/baseline-lock validation to pos.inventory_import_v1.
  -- Strip optional atomic 'records' envelope before computing legacy HMAC so existing
  -- pos.inventory_import_v1 contract remains strictly preserved.
  recs := cmd->'records';
  legacy_payload := (cmd - 'records')::text;
  select extensions.hmac(
    convert_to('inventory-v1:branch_valayapatty:' || uid || ':' || deadline || ':' || legacy_payload, 'UTF8'),
    material,
    'sha256'
  )
  into strict legacy
  from pos.owner_broker_key
  where singleton;

  begin
    perform pos.inventory_import_v1(uid, deadline, legacy_payload, legacy);
  exception when unique_violation then
    raise exception 'DUPLICATE_INVOICE';
  end;

  -- Atomically persist FIFO lots, GRN_IN movements, balanced journals, purchaseReceipts,
  -- and updated inventory baseline manifest inside the same transaction (least privilege:
  -- runtime role needs NO direct INSERT/UPDATE on pos.checkout_candidate_documents).
  if recs is not null and jsonb_typeof(recs) = 'object' then
    for rec in select value from jsonb_array_elements(coalesce(recs->'lots', '[]'::jsonb)) loop
      insert into pos.checkout_candidate_documents (organization_id, outlet_id, collection_path, document_id, body)
      values (org, outlet, 'posInventory/' || outlet || '/lots', rec->>'id', rec);
    end loop;

    for rec in select value from jsonb_array_elements(coalesce(recs->'movements', '[]'::jsonb)) loop
      insert into pos.checkout_candidate_documents (organization_id, outlet_id, collection_path, document_id, body)
      values (org, outlet, 'posInventory/' || outlet || '/movements', rec->>'id', rec);
    end loop;

    for rec in select value from jsonb_array_elements(coalesce(recs->'journals', '[]'::jsonb)) loop
      insert into pos.checkout_candidate_documents (organization_id, outlet_id, collection_path, document_id, body)
      values (org, outlet, 'posInventory/' || outlet || '/journals', rec->>'id', rec);
    end loop;

    for rec in select value from jsonb_array_elements(coalesce(recs->'purchaseReceipts', '[]'::jsonb)) loop
      insert into pos.checkout_candidate_documents (organization_id, outlet_id, collection_path, document_id, body)
      values (org, outlet, 'posInventory/' || outlet || '/purchaseReceipts', rec->>'id', rec);
    end loop;

    if recs->'manifest' is not null and jsonb_typeof(recs->'manifest') = 'object' then
      insert into pos.checkout_candidate_documents (organization_id, outlet_id, collection_path, document_id, body)
      values (org, outlet, 'posInventory', outlet, recs->'manifest')
      on conflict (organization_id, outlet_id, collection_path, document_id)
      do update set body = excluded.body, updated_at = clock_timestamp();
    end if;
  end if;
end $$;

revoke all on function pos_google.confirm_purchase_v1(uuid, uuid, bigint, text, bytea) from public, anon, authenticated, service_role;
grant execute on function pos_google.confirm_purchase_v1(uuid, uuid, bigint, text, bytea) to paanagam_pos_runtime;

commit;
