-- DBA-reviewed candidate migration: narrowly scoped DEMO-001 receipt diagnostic functions.
-- Do NOT apply to production before review.
-- Preserves least privilege: paanagam_pos_runtime receives NO direct INSERT on pos.checkout_candidate_documents.
-- Hard-codes organization_id='paanagam', outlet_id='branch_valayapatty', document_id='DEMO-001',
-- recipient='+917871797171', and transport='META_CLOUD_API'.
-- Zero sales, zero inventory movements, zero finance postings, zero PBOS access.

begin;

create or replace function pos.claim_demo_receipt_v1(
  p_recipient text,
  p_at timestamptz default clock_timestamp()
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  if p_recipient is distinct from '+917871797171' then
    raise exception 'Unauthorized demo receipt recipient';
  end if;

  insert into pos.checkout_candidate_documents (
    organization_id,
    outlet_id,
    collection_path,
    document_id,
    body
  )
  values (
    'paanagam',
    'branch_valayapatty',
    'posInventory/branch_valayapatty/receiptDemoClaims',
    'DEMO-001',
    jsonb_build_object(
      'id', 'DEMO-001',
      'state', 'CLAIMED',
      'transport', 'META_CLOUD_API',
      'recipient', '+917871797171',
      'at', coalesce(p_at, clock_timestamp())
    )
  )
  on conflict (organization_id, outlet_id, collection_path, document_id) do nothing;

  get diagnostics v_inserted = row_count;
  if v_inserted = 1 then
    return 'CLAIMED';
  end if;
  return 'ALREADY_SENT';
end $$;

create or replace function pos.record_demo_receipt_result_v1(
  p_state text,
  p_provider_id text,
  p_recipient text,
  p_at timestamptz default clock_timestamp()
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_recipient is distinct from '+917871797171' then
    raise exception 'Unauthorized demo receipt recipient';
  end if;

  if p_state is null or p_state not in ('ACCEPTED', 'REJECTED', 'REVIEW') then
    raise exception 'Invalid demo receipt state';
  end if;

  if p_state = 'ACCEPTED' and p_provider_id is null then
    raise exception 'Accepted demo receipt requires provider message ID';
  end if;

  if p_provider_id is not null and (length(p_provider_id)>512 or p_provider_id !~ '^wamid\.[^[:space:]]+$') then
    raise exception 'Invalid provider message ID';
  end if;

  if not exists (
    select 1
    from pos.checkout_candidate_documents
    where organization_id = 'paanagam'
      and outlet_id = 'branch_valayapatty'
      and collection_path = 'posInventory/branch_valayapatty/receiptDemoClaims'
      and document_id = 'DEMO-001'
  ) then
    raise exception 'Demo receipt must be claimed before recording a result';
  end if;

  insert into pos.checkout_candidate_documents (
    organization_id,
    outlet_id,
    collection_path,
    document_id,
    body
  )
  values (
    'paanagam',
    'branch_valayapatty',
    'posInventory/branch_valayapatty/receiptDemoResults',
    'DEMO-001',
    jsonb_build_object(
      'id', 'DEMO-001',
      'state', p_state,
      'providerId', p_provider_id,
      'transport', 'META_CLOUD_API',
      'recipient', '+917871797171',
      'at', coalesce(p_at, clock_timestamp())
    )
  )
  on conflict (organization_id, outlet_id, collection_path, document_id) do nothing;
end $$;

revoke all on function pos.claim_demo_receipt_v1(text, timestamptz) from public, anon, authenticated, service_role;
revoke all on function pos.record_demo_receipt_result_v1(text, text, text, timestamptz) from public, anon, authenticated, service_role;
grant execute on function pos.claim_demo_receipt_v1(text, timestamptz) to paanagam_pos_runtime;
grant execute on function pos.record_demo_receipt_result_v1(text, text, text, timestamptz) to paanagam_pos_runtime;

commit;
