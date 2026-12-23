-- POS only. Additive, no account changes. Existing Google and TOTP proofs both required.
begin;
set local lock_timeout='3s';
do $$ begin
 if to_regprocedure('pos.owner_mfa_v1(uuid,uuid,bigint,text,bytea)') is null or
    to_regprocedure('pos_google.linked_owner(uuid,text)') is null or
    to_regclass('pos_google.google_owner_bindings_v1') is null or
    to_regclass('auth.mfa_factors') is null or
    not exists(select from information_schema.columns where table_schema='auth' and table_name='sessions' and column_name='factor_id')
 then raise exception 'Install and verify POS Google broker and owner MFA prerequisites first'; end if;
end $$;
create function pos_google.owner_admin_v1(uid uuid,sid uuid,deadline bigint,proof bytea)
returns boolean language sql stable strict security definer set search_path='' as $$
 select pos.owner_mfa_v1(uid,sid,deadline,'aal2',proof) is true and exists (
  select from pos.checkout_candidate_documents d where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty'
  and d.collection_path='branches' and d.document_id='branch_valayapatty' and d.body->'active'='true'::jsonb
 ) and exists (
  select from pos_google.google_owner_bindings_v1 b
  join auth.identities i on i.user_id=b.user_id and i.provider='google' and i.provider_id=b.google_subject
  where b.user_id=uid and b.session_id=sid and pos_google.linked_owner(uid,b.google_subject)
  and b.verified_at<=extract(epoch from statement_timestamp()) and b.expires_at>extract(epoch from statement_timestamp())
  and (select count(*) from auth.identities j where j.user_id=uid and j.provider='google')=1
 );
$$;
revoke all on function pos_google.owner_admin_v1(uuid,uuid,bigint,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.owner_admin_v1(uuid,uuid,bigint,bytea) to paanagam_pos_runtime;
commit;
