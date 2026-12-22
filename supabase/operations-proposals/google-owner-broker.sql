-- REVIEW-ONLY proposal. Not a migration; do not execute on hosted Supabase.
-- Scope: exact existing owner, separate application key, never elevate AAL.
begin;
create table pos.google_owner_challenges_v1 (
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
alter table pos.google_owner_challenges_v1 enable row level security;
alter table pos.google_owner_challenges_v1 force row level security;
revoke all on pos.google_owner_challenges_v1 from public,anon,authenticated;
-- Only this app's existing restricted server role may reserve its own short-lived challenges.
create policy google_owner_challenge_runtime on pos.google_owner_challenges_v1
 for all to paanagam_pos_runtime using (true) with check (true);
grant select,insert,update,delete on pos.google_owner_challenges_v1 to paanagam_pos_runtime;

create table pos.google_owner_bindings_v1 (
 session_id uuid primary key, user_id uuid not null,
 google_subject text not null check (google_subject ~ '^[0-9]{1,64}$'),
 challenge_id text not null unique,
 verified_at bigint not null, expires_at bigint not null,
 check (expires_at>verified_at and expires_at<=verified_at+3600)
);
alter table pos.google_owner_bindings_v1 enable row level security;
alter table pos.google_owner_bindings_v1 force row level security;
revoke all on pos.google_owner_bindings_v1 from public,anon,authenticated,paanagam_pos_runtime;
-- Private lookup. Never grant runtime direct auth.users/auth.sessions/auth.identities access.
create function pos.google_owner_evidence_private_v1(uid uuid,sid uuid)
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
 and lower(u.email)='paanagamvpt@gmail.com' and u.email_confirmed_at is not null
 and u.deleted_at is null and u.is_anonymous is false
 and (u.banned_until is null or u.banned_until<=now())
 and (s.not_after is null or s.not_after>now())
 and s.aal::text in ('aal1','aal2') and i.provider_id ~ '^[0-9]{1,64}$'
 and (select count(*) from auth.identities j where j.user_id=u.id and j.provider='google')=1
 $fn$;
revoke all on function pos.google_owner_evidence_private_v1(uuid,uuid) from public,anon,authenticated,paanagam_pos_runtime;

create function pos.google_owner_proof_private_v1(message text,deadline bigint,proof bytea)
 returns boolean language plpgsql strict set search_path='' as $fn$
 declare stamp bigint:=floor(extract(epoch from clock_timestamp())); expected bytea;
 begin
 if deadline<=stamp or deadline>stamp+30 or octet_length(proof)<>32 then return false; end if;
 select extensions.hmac(convert_to(message,'UTF8'),material,'sha256') into expected from pos.owner_broker_key where singleton;
 return expected is not null and sha256(expected)=sha256(proof);
 end $fn$;
revoke all on function pos.google_owner_proof_private_v1(text,bigint,bytea) from public,anon,authenticated,paanagam_pos_runtime;

create function pos.google_owner_evidence_v1(uid uuid,sid uuid,deadline bigint,proof bytea)
 returns jsonb language plpgsql strict security definer set search_path='' as $fn$
 begin
 if not pos.google_owner_proof_private_v1('google-evidence-v1:pos:'||uid::text||':'||sid::text||':'||deadline::text,deadline,proof)
 then return null; end if;
 return pos.google_owner_evidence_private_v1(uid,sid);
 end $fn$;
revoke all on function pos.google_owner_evidence_v1(uuid,uuid,bigint,bytea) from public,anon,authenticated;
grant execute on function pos.google_owner_evidence_v1(uuid,uuid,bigint,bytea) to paanagam_pos_runtime;

-- Atomic challenge consumption and binding insertion. Server signs only after verifying
-- Google's ID token and exchanging that exact token for the Supabase session.
create function pos.google_owner_finish_v1(cid text,res text,uid uuid,sid uuid,subject text,until_epoch bigint,deadline bigint,proof bytea)
 returns boolean language plpgsql strict security definer set search_path='' as $fn$
 declare stamp bigint:=floor(extract(epoch from clock_timestamp())); ev jsonb; c pos.google_owner_challenges_v1%rowtype;
 begin
 if cid !~ '^[a-f0-9]{64}$' or res !~ '^[a-f0-9]{64}$' or subject !~ '^[0-9]{1,64}$'
 or until_epoch<=stamp or until_epoch>stamp+3600 then return false; end if;
 if not pos.google_owner_proof_private_v1('google-finish-v1:pos:'||cid||':'||res||':'||uid::text||':'||sid::text||':'||subject||':'||until_epoch::text||':'||deadline::text,deadline,proof)
 then return false; end if;
 select * into c from pos.google_owner_challenges_v1 where id=cid for update;
 if not found or c.consumed or c.reservation is distinct from res or c.expires_at<=stamp or c.issued_at>stamp then return false; end if;
 ev:=pos.google_owner_evidence_private_v1(uid,sid);
 if ev is null or ev->>'googleSubject' is distinct from subject or (ev->>'createdAt')::bigint<c.issued_at then return false; end if;
 insert into pos.google_owner_bindings_v1(session_id,user_id,google_subject,challenge_id,verified_at,expires_at)
 values(sid,uid,subject,cid,stamp,until_epoch) on conflict do nothing;
 if not found then return false; end if;
 update pos.google_owner_challenges_v1 set consumed=true where id=cid;
 return true;
 end $fn$;
revoke all on function pos.google_owner_finish_v1(text,text,uuid,uuid,text,bigint,bigint,bytea) from public,anon,authenticated;
grant execute on function pos.google_owner_finish_v1(text,text,uuid,uuid,text,bigint,bigint,bytea) to paanagam_pos_runtime;

-- Read current binding on every optional-owner request. Real session and membership must remain valid.
create function pos.verify_google_owner_v1(uid uuid,sid uuid,deadline bigint,proof bytea)
 returns text language plpgsql strict security definer set search_path='' as $fn$
 declare ev jsonb; stamp bigint:=floor(extract(epoch from clock_timestamp()));
 begin
 if not pos.google_owner_proof_private_v1('google-lookup-v1:pos:'||uid::text||':'||sid::text||':'||deadline::text,deadline,proof)
 then return null; end if;
 ev:=pos.google_owner_evidence_private_v1(uid,sid);
 if ev is not null and exists(select 1 from pos.google_owner_bindings_v1 b where b.session_id=sid and b.user_id=uid
 and b.google_subject=ev->>'googleSubject' and b.verified_at<=stamp and b.expires_at>stamp)
 then return 'OWNER'; end if;
 return null;
 end $fn$;
revoke all on function pos.verify_google_owner_v1(uuid,uuid,bigint,bytea) from public,anon,authenticated;
grant execute on function pos.verify_google_owner_v1(uuid,uuid,bigint,bytea) to paanagam_pos_runtime;
commit;
