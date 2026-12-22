-- Review separately before rollout. No account, membership or factor writes.
-- Roll back the application first, then DROP FUNCTION pos.owner_mfa_v1(uuid,uuid,bigint,text,bytea);
begin;
set local lock_timeout='3s';
create function pos.owner_mfa_v1(uid uuid,sid uuid,deadline bigint,assurance text,proof bytea)
returns boolean language plpgsql stable strict security definer set search_path='' as $$
declare
 stamp bigint := floor(extract(epoch from statement_timestamp()));
 expected bytea;
begin
 if assurance not in ('aal1','aal2') or deadline<=stamp or deadline>stamp+30 or octet_length(proof)<>32 then return false; end if;
 select extensions.hmac(convert_to('owner-mfa-v1:pos:paanagam:branch_valayapatty:'||
  assurance||':'||uid::text||':'||sid::text||':'||deadline::text,'UTF8'),material,'sha256')
 into expected from pos.owner_broker_key where singleton;
 if expected is null or sha256(expected)<>sha256(proof) then return false; end if;
 if not exists (
  select from pos.auth_memberships m join auth.users u on u.id=m.user_id
  join auth.sessions s on s.user_id=u.id and s.id=sid
  where m.user_id=uid and m.organization_id='paanagam' and m.outlet_id='branch_valayapatty'
   and m.status='active' and m.role='OWNER'
   and u.email_confirmed_at is not null and u.deleted_at is null and u.is_anonymous is false
   and (u.banned_until is null or u.banned_until<=now())
   and (s.not_after is null or s.not_after>now()) and s.aal::text=assurance
 ) then return false; end if;
 if assurance='aal1' then
  -- Eligibility only. No verified factor may be displaced by a password session.
  return not exists (select from auth.mfa_factors f where f.user_id=uid and f.status::text='verified');
 end if;
 return pos.resolve_active_membership(uid,sid,'paanagam','branch_valayapatty','aal2') is not distinct from 'OWNER'
  and exists (select from auth.sessions s join auth.mfa_factors f on f.id=s.factor_id and f.user_id=s.user_id
   where s.user_id=uid and s.id=sid and f.factor_type::text='totp' and f.status::text='verified');
end $$;
revoke all on function pos.owner_mfa_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos.owner_mfa_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
