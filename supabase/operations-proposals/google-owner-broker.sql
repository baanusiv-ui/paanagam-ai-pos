-- REVIEW-ONLY proposal. Not a migration; do not execute on hosted Supabase.
-- Scope: exact existing owner, separate application key, never elevate AAL.
begin;
set local lock_timeout='3s';
create schema pos_google;
revoke all on schema pos_google from public,anon,authenticated,service_role;
grant usage on schema pos_google to paanagam_pos_runtime;
-- Private owner-approved pins only. No automatic enrollment by email or app role.
create table pos_google.approved_owner (
 user_id uuid primary key,
 google_subject text unique not null check (google_subject ~ '^[0-9]{1,64}$'),
 email_digest text unique not null check (email_digest in ('0ff1932582939f84fb6d54aa1a1e486de85a9a7e07eed24d52f5586c8dac4fb6','cc525874036dcca589648fe371ff764f102f388e54a249be658851547bac14fa'))
);
alter table pos_google.approved_owner enable row level security;
alter table pos_google.approved_owner force row level security;
revoke all on pos_google.approved_owner from public,anon,authenticated,service_role,paanagam_pos_runtime;
create function pos_google.linked_owner(uid uuid,subject text) returns boolean
 language sql stable strict set search_path='' as $$
 select exists(select from pos_google.approved_owner p
 join auth.users u on u.id=p.user_id
 join auth.identities i on i.user_id=u.id and i.provider='google' and i.provider_id=p.google_subject
 join pos.auth_memberships m on m.user_id=u.id
 where p.user_id=uid and p.google_subject=subject
 and encode(sha256(convert_to(lower(u.email),'UTF8')),'hex')=p.email_digest
 and i.identity_data->>'sub'=p.google_subject and lower(i.identity_data->>'email')=lower(u.email)
 and i.identity_data->>'email_verified'='true'
 and u.email_confirmed_at is not null and u.deleted_at is null and u.is_anonymous is false
 and (u.banned_until is null or u.banned_until<=now())
 and m.role='OWNER' and m.status='active' and m.organization_id='paanagam' and m.outlet_id='branch_valayapatty'
 and (select count(*) from auth.identities j where j.user_id=u.id and j.provider='google')=1)
$$;
revoke all on function pos_google.linked_owner(uuid,text) from public,anon,authenticated,service_role,paanagam_pos_runtime;
create function pos_google.approved_uid(subject text,digest text) returns uuid
 language sql stable strict security definer set search_path='' as $$
 select user_id from pos_google.approved_owner where google_subject=subject and email_digest=digest
 and pos_google.linked_owner(user_id,google_subject)
$$;
revoke all on function pos_google.approved_uid(text,text) from public,anon,authenticated,service_role;
grant execute on function pos_google.approved_uid(text,text) to paanagam_pos_runtime;

create table pos_google.google_owner_challenges_v1 (
 id text primary key check (id ~ '^[a-f0-9]{64}$'),
 browser_hash text not null check (browser_hash ~ '^[a-f0-9]{64}$'),
 raw_nonce text not null check (raw_nonce ~ '^[a-f0-9]{64}$'),
 nonce text not null check (nonce ~ '^[a-f0-9]{64}$'),
 issued_at bigint not null, expires_at bigint not null,
 reservation text check (reservation ~ '^[a-f0-9]{64}$'),
 consumed boolean not null default false,
 check (expires_at=issued_at+300),
 check (nonce=encode(sha256(convert_to(raw_nonce,'UTF8')),'hex'))
);
alter table pos_google.google_owner_challenges_v1 enable row level security;
alter table pos_google.google_owner_challenges_v1 force row level security;
revoke all on pos_google.google_owner_challenges_v1 from public,anon,authenticated,service_role;
-- Only this app's existing restricted server role may reserve its own short-lived challenges.
create policy google_owner_challenge_runtime on pos_google.google_owner_challenges_v1
 for all to paanagam_pos_runtime using (true) with check (true);
grant select,insert,update,delete on pos_google.google_owner_challenges_v1 to paanagam_pos_runtime;

create table pos_google.google_owner_bindings_v1 (
 session_id uuid primary key, user_id uuid not null,
 google_subject text not null check (google_subject ~ '^[0-9]{1,64}$'),
 challenge_id text not null unique,
 verified_at bigint not null, expires_at bigint not null,
 check (expires_at>verified_at and expires_at<=verified_at+3600)
);
alter table pos_google.google_owner_bindings_v1 enable row level security;
alter table pos_google.google_owner_bindings_v1 force row level security;
revoke all on pos_google.google_owner_bindings_v1 from public,anon,authenticated,service_role,paanagam_pos_runtime;
-- Private lookup. Never grant runtime direct auth.users/auth.sessions/auth.identities access.
create function pos_google.google_owner_evidence_private_v1(uid uuid,sid uuid)
 returns jsonb language sql stable set search_path='' as $fn$
 select jsonb_build_object(
 'userId',m.user_id,'sessionId',s.id,'createdAt',floor(extract(epoch from s.created_at))::bigint,
 'aal',s.aal::text,'googleSubject',i.provider_id,'role',m.role,'status',m.status,
 'organizationId',m.organization_id,'outletId',m.outlet_id)
 from pos.auth_memberships m
 join auth.users u on u.id=m.user_id
 join auth.sessions s on s.user_id=u.id and s.id=sid
 join auth.identities i on i.user_id=u.id and i.provider='google'
 where m.user_id=uid and m.organization_id='paanagam' and m.outlet_id='branch_valayapatty'
 and m.role='OWNER' and m.status='active'
 and pos_google.linked_owner(u.id,i.provider_id) and u.email_confirmed_at is not null
 and u.deleted_at is null and u.is_anonymous is false
 and (u.banned_until is null or u.banned_until<=now())
 and (s.not_after is null or s.not_after>now())
 and s.aal::text='aal1' and i.provider_id ~ '^[0-9]{1,64}$'
 and (select count(*) from auth.identities j where j.user_id=u.id and j.provider='google')=1
 $fn$;
revoke all on function pos_google.google_owner_evidence_private_v1(uuid,uuid) from public,anon,authenticated,service_role,paanagam_pos_runtime;

create function pos_google.google_owner_proof_private_v1(message text,deadline bigint,proof bytea)
 returns boolean language plpgsql strict set search_path='' as $fn$
 declare stamp bigint:=floor(extract(epoch from clock_timestamp())); expected bytea;
 begin
 if deadline<=stamp or deadline>stamp+30 or octet_length(proof)<>32 then return false; end if;
 select extensions.hmac(convert_to(message,'UTF8'),material,'sha256') into expected from pos.owner_broker_key where singleton;
 return expected is not null and sha256(expected)=sha256(proof);
 end $fn$;
revoke all on function pos_google.google_owner_proof_private_v1(text,bigint,bytea) from public,anon,authenticated,service_role,paanagam_pos_runtime;

create function pos_google.google_owner_evidence_v1(uid uuid,sid uuid,deadline bigint,proof bytea)
 returns jsonb language plpgsql strict security definer set search_path='' as $fn$
 begin
 if not pos_google.google_owner_proof_private_v1('google-evidence-v1:pos:'||uid::text||':'||sid::text||':'||deadline::text,deadline,proof)
 then return null; end if;
 return pos_google.google_owner_evidence_private_v1(uid,sid);
 end $fn$;
revoke all on function pos_google.google_owner_evidence_v1(uuid,uuid,bigint,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.google_owner_evidence_v1(uuid,uuid,bigint,bytea) to paanagam_pos_runtime;

-- Atomic challenge consumption and binding insertion. Server signs only after verifying
-- Google's ID token and exchanging that exact token for the Supabase session.
create function pos_google.google_owner_finish_v1(cid text,res text,uid uuid,sid uuid,subject text,until_epoch bigint,deadline bigint,proof bytea)
 returns boolean language plpgsql strict security definer set search_path='' as $fn$
 declare stamp bigint:=floor(extract(epoch from clock_timestamp())); ev jsonb; c pos_google.google_owner_challenges_v1%rowtype;
 begin
 if cid !~ '^[a-f0-9]{64}$' or res !~ '^[a-f0-9]{64}$' or subject !~ '^[0-9]{1,64}$'
 or until_epoch<=stamp or until_epoch>stamp+3600 then return false; end if;
 if not pos_google.google_owner_proof_private_v1('google-finish-v1:pos:'||cid||':'||res||':'||uid::text||':'||sid::text||':'||subject||':'||until_epoch::text||':'||deadline::text,deadline,proof)
 then return false; end if;
 select * into c from pos_google.google_owner_challenges_v1 where id=cid for update;
 if not found or c.consumed or c.reservation is distinct from res or c.expires_at<=stamp or c.issued_at>stamp then return false; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null or ev->>'googleSubject' is distinct from subject or (ev->>'createdAt')::bigint<c.issued_at then return false; end if;
 insert into pos_google.google_owner_bindings_v1(session_id,user_id,google_subject,challenge_id,verified_at,expires_at)
 values(sid,uid,subject,cid,stamp,until_epoch) on conflict do nothing;
 if not found then return false; end if;
 update pos_google.google_owner_challenges_v1 set consumed=true where id=cid;
 return true;
 end $fn$;
revoke all on function pos_google.google_owner_finish_v1(text,text,uuid,uuid,text,bigint,bigint,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.google_owner_finish_v1(text,text,uuid,uuid,text,bigint,bigint,bytea) to paanagam_pos_runtime;

-- Read current binding on every optional-owner request. Real session and membership must remain valid.
create function pos_google.verify_google_owner_v1(uid uuid,sid uuid,deadline bigint,proof bytea)
 returns text language plpgsql strict security definer set search_path='' as $fn$
 declare ev jsonb; stamp bigint:=floor(extract(epoch from clock_timestamp()));
 begin
 if not pos_google.google_owner_proof_private_v1('google-lookup-v1:pos:'||uid::text||':'||sid::text||':'||deadline::text,deadline,proof)
 then return null; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is not null and exists(select 1 from pos_google.google_owner_bindings_v1 b where b.session_id=sid and b.user_id=uid
 and b.google_subject=ev->>'googleSubject' and b.verified_at<=stamp and b.expires_at>stamp)
 then return 'OWNER'; end if;
 return null;
 end $fn$;
revoke all on function pos_google.verify_google_owner_v1(uuid,uuid,bigint,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.verify_google_owner_v1(uuid,uuid,bigint,bytea) to paanagam_pos_runtime;
-- Two bounded shared buckets, including across Render restarts.
create table pos_google.budget(op text primary key check(op in ('challenge','exchange')), minute bigint not null, used integer not null);
alter table pos_google.budget enable row level security;
alter table pos_google.budget force row level security;
revoke all on pos_google.budget from public,anon,authenticated,service_role,paanagam_pos_runtime;
create function pos_google.take_budget(operation text) returns boolean
 language plpgsql strict security definer set search_path='' as $$
 declare stamp bigint:=floor(extract(epoch from clock_timestamp())); n integer;
 begin
 insert into pos_google.budget as b values(operation,stamp/60,1)
 on conflict(op) do update set minute=excluded.minute,used=case when b.minute=excluded.minute then b.used+1 else 1 end
 where b.minute<>excluded.minute or b.used<30 returning used into n;
 if n is null then return false; end if;
 if n=1 then
  delete from pos_google.google_owner_bindings_v1 where expires_at<=stamp;
  delete from pos_google.google_owner_challenges_v1 where expires_at<=stamp;
 end if;
 return true;
 end $$;
revoke all on function pos_google.take_budget(text) from public,anon,authenticated,service_role;
grant execute on function pos_google.take_budget(text) to paanagam_pos_runtime;
create function pos_google.ready() returns boolean language sql stable security definer set search_path='' as $$
 select count(*)=2 and bool_and(pos_google.linked_owner(user_id,google_subject)) from pos_google.approved_owner
$$;
revoke all on function pos_google.ready() from public,anon,authenticated,service_role;
grant execute on function pos_google.ready() to paanagam_pos_runtime;
-- Keep this evidence independent of short-lived session cleanup.
create table pos_google.purchase_evidence(
 preview_digest text primary key, audit_id text unique not null, owner_id uuid not null,
 session_id uuid not null, google_subject text not null, verified_at bigint not null,
 confirmed_at bigint not null, audit jsonb not null
);
alter table pos_google.purchase_evidence enable row level security;
alter table pos_google.purchase_evidence force row level security;
revoke all on pos_google.purchase_evidence from public,anon,authenticated,service_role,paanagam_pos_runtime;
create function pos_google.reject_evidence_change() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Purchase evidence is immutable'; end $$;
create trigger immutable_evidence before update or delete or truncate on pos_google.purchase_evidence
 for each statement execute function pos_google.reject_evidence_change();
revoke all on function pos_google.reject_evidence_change() from public,anon,authenticated,service_role,paanagam_pos_runtime;

-- The existing import procedure still owns invoice claims and baseline locks.
create function pos_google.confirm_purchase_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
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
 and verified_at between stamp-299 and stamp and expires_at>stamp for share;
 if not found or (ev->>'createdAt')::bigint not between stamp-299 and stamp then
  raise exception 'Recent Google verification required'; end if;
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
