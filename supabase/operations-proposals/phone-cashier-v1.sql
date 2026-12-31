create function pos_google.phone_cashier_v1(device_key text, deadline bigint, proof bytea)
returns text language plpgsql security definer set search_path=pg_catalog as $$
begin
 if device_key is null or deadline is null or length(device_key)<>122 or
 pos_google.google_owner_proof_private_v1('phone-cashier-v1:'||deadline||':'||device_key,deadline,proof) is not true then return null; end if;
 return (select 'phone_'||i.invitation_id::text from pos_google.cashier_phone_requests p
 join pos.staff_invitations i using(invitation_id)
 join pos.checkout_candidate_documents d on d.organization_id=i.organization_id and d.outlet_id=i.outlet_id
 and d.collection_path='users' and d.document_id='phone_'||i.invitation_id::text
 where i.organization_id='paanagam' and i.outlet_id='branch_valayapatty' and i.role='CASHIER'
 and i.state='reserved' and i.invited_user_id is null and i.expires_at is null and i.claimed_at is null
 and p.public_key=device_key and p.approved_at is not null and d.body->>'role'='CASHIER'
 and d.body->>'active'='true' and d.body->>'uid'=d.document_id and d.body->>'branchId'=i.outlet_id);
end $$;
revoke all on function pos_google.phone_cashier_v1(text,bigint,bytea) from public,anon,authenticated;
grant execute on function pos_google.phone_cashier_v1(text,bigint,bytea) to paanagam_pos_runtime;