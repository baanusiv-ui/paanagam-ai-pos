grant execute on function pos.staff_broker_v1(uuid,uuid,bigint,text,bytea,bytea) to paanagam_pos_runtime;
alter table pos.staff_invitations
 add column invite_hash bytea, add column expires_at timestamptz,
 add column claimed_at timestamptz, add column accepted_at timestamptz,
 add column sessions_after timestamptz;
create table pos.staff_events(
 event_id uuid primary key default gen_random_uuid(), occurred_at timestamptz not null default clock_timestamp(),
 invitation_id uuid not null references pos.staff_invitations, actor uuid, event text not null,
 organization_id text not null default 'paanagam' check(organization_id='paanagam'),
 outlet_id text not null default 'branch_valayapatty' check(outlet_id='branch_valayapatty'));
alter table pos.staff_events enable row level security;
alter table pos.staff_events force row level security;
revoke all on pos.staff_events from public, anon, authenticated, paanagam_pos_runtime;

-- Only the isolated edge worker may exchange a random, short-lived owner invitation.
create function public.pos_claim_staff_invite_v1(secret text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare i pos.staff_invitations;
begin
 if secret is null or secret !~ '^[0-9a-f]{64}$' then raise exception 'Invalid invitation'; end if;
 update pos.staff_invitations set invite_hash=null,claimed_at=clock_timestamp(),updated_at=clock_timestamp()
 where organization_id='paanagam' and outlet_id='branch_valayapatty' and state='reserved'
 and role in ('CASHIER','BRANCH_MANAGER','INVENTORY_MANAGER')
 and invite_hash=sha256(convert_to(secret,'UTF8')) and expires_at>clock_timestamp()
 and exists(select from pos.auth_memberships m where m.user_id=requested_by and m.organization_id='paanagam'
 and m.outlet_id='branch_valayapatty' and m.role='OWNER' and m.status='active')
 returning * into strict i;
 insert into pos.staff_events(invitation_id,event) values(i.invitation_id,'claimed');
 return jsonb_build_object('email',i.email,'existing',exists(select from auth.users where lower(email)=i.email));
end $$;
revoke all on function public.pos_claim_staff_invite_v1(text) from public,anon,authenticated,paanagam_pos_runtime;
grant execute on function public.pos_claim_staff_invite_v1(text) to service_role;

create function pos.staff_broker_v1(p_uid uuid,p_sid uuid,deadline bigint,payload text,signature bytea,owner_proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 org constant text:='paanagam'; outlet constant text:='branch_valayapatty';
 stamp bigint:=floor(extract(epoch from clock_timestamp()));
 expected bytea; arg jsonb:=payload::jsonb; op text:=arg->>'op';
 i pos.staff_invitations; mail text; mfa boolean; issued timestamptz; secret text;
 result jsonb:='{}'::jsonb; staff_role text;
begin
 select extensions.hmac(convert_to('staff-v1:pos:paanagam:branch_valayapatty:'||p_uid||':'||p_sid||':'||deadline||':'||payload,'UTF8'),material,'sha256')
 into expected from pos.owner_broker_key where singleton;
 if expected is null or signature is null or sha256(expected)<>sha256(signature) or deadline<=stamp or deadline>stamp+30
 or not exists(select from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='branches' and document_id=outlet and body->>'active'='true')
 then raise exception 'Unauthorized'; end if;
 select lower(u.email),s.created_at,coalesce(s.aal::text='aal2' and f.status::text='verified' and f.factor_type::text='totp',false)
 into strict mail,issued,mfa from auth.users u join auth.sessions s on s.user_id=u.id
 left join auth.mfa_factors f on f.user_id=u.id and f.id=s.factor_id
 where u.id=p_uid and s.id=p_sid and u.email_confirmed_at is not null and u.deleted_at is null
 and not u.is_anonymous and (u.banned_until is null or u.banned_until<=now()) and (s.not_after is null or s.not_after>now());
 if op='lookup' then
  select * into i from pos.staff_invitations where organization_id=org and outlet_id=outlet and email=mail
   and role in ('CASHIER','BRANCH_MANAGER','INVENTORY_MANAGER');
  if not found or i.requested_by=p_uid or i.state='revoked' then return result; end if;
  if i.state='reserved' and i.claimed_at is not null and i.expires_at>now() then
   if i.role='BRANCH_MANAGER' and not mfa then return '{"enroll":true}'::jsonb; end if;
   perform 1 from pos.staff_invitations where invitation_id=i.invitation_id and state='reserved' and claimed_at=i.claimed_at and expires_at>clock_timestamp() for update;
   if not found then return result; end if;
   insert into pos.auth_memberships(user_id,organization_id,outlet_id,role,status) values(p_uid,org,outlet,i.role,'pending');
   update pos.staff_invitations set state='invited',invited_user_id=p_uid,accepted_at=clock_timestamp(),updated_at=clock_timestamp()
    where invitation_id=i.invitation_id and state='reserved' and claimed_at=i.claimed_at and expires_at>clock_timestamp();
   if not found then raise exception 'Invitation changed'; end if;
   insert into pos.staff_events(invitation_id,actor,event) values(i.invitation_id,p_uid,'accepted');
   return '{"pending":true}'::jsonb;
  end if;
  if i.invited_user_id is distinct from p_uid or (i.role='BRANCH_MANAGER' and not mfa) then return result; end if;
  if i.state='invited' then return '{"pending":true}'::jsonb; end if;
  if i.state='activated' and issued>i.sessions_after and i.approved_by<>p_uid then
   staff_role:=pos.resolve_active_membership(p_uid,p_sid,org,outlet,case when i.role='BRANCH_MANAGER' then 'aal2' when mfa then 'aal2' else 'aal1' end);
   if staff_role=i.role then return jsonb_build_object('role',staff_role,'name',i.display_name); end if;
  end if;
  return result;
 end if;
 if not mfa or pos.verify_opening_owner(p_uid,p_sid,deadline,owner_proof) is distinct from 'OWNER' then raise exception 'Owner required'; end if;
 if op='list' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',invitation_id,'email',email,'name',display_name,'role',role,
   'state',state,'claimed',claimed_at is not null,'expires',expires_at,'accepted',accepted_at) order by created_at)
   from pos.staff_invitations where organization_id=org and outlet_id=outlet and role in ('CASHIER','BRANCH_MANAGER','INVENTORY_MANAGER')),'[]');
 elsif op='add' then
  if arg->>'role' is null or lower(trim(arg->>'email'))=mail or lower(trim(arg->>'email')) !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or arg->>'role' not in ('CASHIER','BRANCH_MANAGER','INVENTORY_MANAGER') or trim(arg->>'name')='' then raise exception 'Invalid staff details'; end if;
  insert into pos.staff_invitations(invitation_id,organization_id,outlet_id,email,display_name,role,requested_by)
   values(gen_random_uuid(),org,outlet,lower(trim(arg->>'email')),trim(arg->>'name'),arg->>'role',p_uid) returning * into i;
 else
  select * into strict i from pos.staff_invitations where organization_id=org and outlet_id=outlet and invitation_id=(arg->>'id')::uuid
   and role in ('CASHIER','BRANCH_MANAGER','INVENTORY_MANAGER') and invited_user_id is distinct from p_uid for update;
  if op in ('invite','cancel') and i.state='reserved' then
   if op='invite' then secret:=encode(extensions.gen_random_bytes(32),'hex'); result:=jsonb_build_object('code',secret); end if;
   update pos.staff_invitations set invite_hash=sha256(convert_to(secret,'UTF8')),claimed_at=null,requested_by=p_uid,
    expires_at=case when secret is not null then clock_timestamp()+interval '24 hours' end,updated_at=clock_timestamp() where invitation_id=i.invitation_id;
  elsif (op='activate' and i.state in ('invited','revoked') or op in ('deactivate','revoke') and i.state='activated')
    and i.accepted_at is not null and i.invited_user_id is not null then
   update pos.staff_invitations set state=case when op='deactivate' then 'revoked' else 'activated' end,
    approved_by=p_uid,approved_at=clock_timestamp(),sessions_after=clock_timestamp(),updated_at=clock_timestamp(),
    revoked_by=case when op='deactivate' then p_uid end,revoked_at=case when op='deactivate' then clock_timestamp() end
    where invitation_id=i.invitation_id;
   update pos.auth_memberships set status=case when op='deactivate' then 'revoked' else 'active' end,
    approval_ref='staff:'||i.invitation_id,approved_at=clock_timestamp()
    where organization_id=org and outlet_id=outlet and user_id=i.invited_user_id and role=i.role;
   if not found then raise exception 'Membership mismatch'; end if;
   insert into pos.checkout_candidate_documents as d(organization_id,outlet_id,collection_path,document_id,body)
    values(org,outlet,'users',i.invited_user_id::text,jsonb_build_object('uid',i.invited_user_id,'branchId',outlet,'role',i.role,'name',i.display_name,'active',op<>'deactivate'))
    on conflict(organization_id,outlet_id,collection_path,document_id) do update set body=excluded.body,updated_at=now() where d.body->>'role'=i.role;
   if not found then raise exception 'Mirror mismatch'; end if;
  else raise exception 'Invalid transition'; end if;
 end if;
 insert into pos.staff_events(invitation_id,actor,event) values(i.invitation_id,p_uid,op);
 return result;
end $$;
revoke all on function pos.staff_broker_v1(uuid,uuid,bigint,text,bytea,bytea) from public,anon,authenticated;
grant execute on function pos.staff_broker_v1(uuid,uuid,bigint,text,bytea,bytea) to paanagam_pos_runtime;
