-- DBA-reviewed purchase-only upgrade. Apply after disposable PostgreSQL fixture passes.
-- Preserves signed proof, live membership, identity, binding expiry, audit, grants and atomic transaction.
begin;
create or replace function pos_google.confirm_purchase_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns void language plpgsql security definer set search_path='' as $$
declare
 stamp bigint:=floor(extract(epoch from clock_timestamp()))::bigint;
 ev jsonb; a jsonb; b pos_google.google_owner_bindings_v1%rowtype; legacy bytea;
begin
 if pos_google.google_owner_proof_private_v1(
  'google-purchase-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,
  deadline,proof) is not true then raise exception 'Invalid purchase proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 select * into b from pos_google.google_owner_bindings_v1
 where session_id=sid and user_id=uid and google_subject=ev->>'googleSubject'
 and verified_at<=stamp and expires_at>stamp for share;
 if not found or ev is null or (ev->>'createdAt')::bigint>stamp then
  raise exception 'Verified Google owner session required'; end if;
 a:=payload::jsonb->'audit';
 if (a->>'method'='google_session' and a->>'uid'=uid::text and a->>'branchId'='branch_valayapatty'
  and a->>'previewDigest' ~ '^[0-9a-f]{64}$' and jsonb_array_length(a->'invoices')>0
  and payload::jsonb->'added'='[]'::jsonb and a->'added'='[]'::jsonb) is not true
 then raise exception 'Direct purchase only'; end if;
 insert into pos_google.purchase_evidence values(a->>'previewDigest',a->>'id',uid,sid,b.google_subject,b.verified_at,stamp,a);
 select extensions.hmac(convert_to('inventory-v1:branch_valayapatty:'||uid||':'||deadline||':'||payload,'UTF8'),material,'sha256')
 into strict legacy from pos.owner_broker_key where singleton;
 perform pos.inventory_import_v1(uid,deadline,payload,legacy);
end $$;
revoke all on function pos_google.confirm_purchase_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.confirm_purchase_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
