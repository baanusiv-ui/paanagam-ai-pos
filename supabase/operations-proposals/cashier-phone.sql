create table pos_google.cashier_phone_requests(
 invitation_id uuid primary key references pos.staff_invitations(invitation_id),
 public_key text unique not null, google_subject text unique not null,
 requested_at timestamptz not null default now(), approved_at timestamptz
);
alter table pos_google.cashier_phone_requests enable row level security;
revoke all on pos_google.cashier_phone_requests from public,anon,authenticated,paanagam_pos_runtime;
create function pos_google.request_cashier_phone(payload text,deadline bigint,proof bytea)
returns boolean language plpgsql security definer set search_path=pg_catalog as $$
declare a jsonb; target uuid;
begin
 if deadline is null or payload is null or length(payload)>1024 or
 pos_google.google_owner_proof_private_v1('cashier-phone-v1:'||deadline||':'||payload,deadline,proof) is not true then return false; end if;
 a:=payload::jsonb;
 if coalesce(a->>'key','') !~ '^[A-Za-z0-9_-]{122}$' or coalesce(a->>'subject','') !~ '^[0-9]{5,64}$' then return false; end if;
 select invitation_id into target from pos.staff_invitations
 where organization_id='paanagam' and outlet_id='branch_valayapatty' and role='CASHIER'
 and email=lower(a->>'email') and state='reserved' and expires_at is null and claimed_at is null and invited_user_id is null for update;
 if target is null then return false; end if;
 insert into pos_google.cashier_phone_requests(invitation_id,public_key,google_subject)
 values(target,a->>'key',a->>'subject') on conflict do nothing;
 return exists(select from pos_google.cashier_phone_requests where invitation_id=target and public_key=a->>'key' and google_subject=a->>'subject');
end $$;
revoke all on function pos_google.request_cashier_phone(text,bigint,bytea) from public,anon,authenticated;
grant execute on function pos_google.request_cashier_phone(text,bigint,bytea) to paanagam_pos_runtime;