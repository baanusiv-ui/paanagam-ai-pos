-- Repeatable POS-only role-based MFA upgrade for pos.staff_broker_v1
-- OWNER and BRANCH_MANAGER require AAL2 (TOTP); CASHIER and INVENTORY_MANAGER may use AAL1 or AAL2.

create or replace function pos.staff_broker_v1(
  p_uid uuid,
  p_sid uuid,
  p_deadline bigint,
  p_body text,
  p_proof bytea,
  p_owner_proof bytea
)
returns jsonb
language plpgsql
security definer
set search_path = public, pos, auth, pg_temp
as $$
declare
  org text := 'paanagam';
  outlet text := 'branch_valayapatty';
  stamp bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  secret bytea;
  expected bytea;
  action jsonb;
  op text;
  mail text;
  issued timestamptz;
  mfa boolean;
  i pos.staff_invitations%rowtype;
  staff_role text;
  invite_code text;
  result jsonb := '{}'::jsonb;
begin
  select material into secret from pos.owner_broker_key where singleton = true;
  if secret is null then raise exception 'Broker key missing'; end if;

  expected := hmac(
    'staff-v1:pos:' || org || ':' || outlet || ':' || p_uid::text || ':' || p_sid::text || ':' || p_deadline::text || ':' || p_body,
    secret,
    'sha256'
  );
  if expected is null or p_proof is null or sha256(expected) <> sha256(p_proof)
     or p_deadline <= stamp or p_deadline > stamp + 30
     or not exists (
       select 1 from pos.checkout_candidate_documents
       where organization_id = org and outlet_id = outlet
         and collection_path = 'branches' and document_id = outlet and body->>'active' = 'true'
     ) then
    raise exception 'Unauthorized';
  end if;

  select lower(u.email), s.created_at,
         coalesce(s.aal::text = 'aal2' and f.status::text = 'verified' and f.factor_type::text = 'totp', false)
    into strict mail, issued, mfa
    from auth.users u
    join auth.sessions s on s.user_id = u.id
    left join auth.mfa_factors f on f.user_id = u.id and f.id = s.factor_id
   where u.id = p_uid and s.id = p_sid
     and u.email_confirmed_at is not null and u.deleted_at is null
     and not u.is_anonymous
     and (u.banned_until is null or u.banned_until <= now())
     and (s.not_after is null or s.not_after > now());

  action := p_body::jsonb;
  op := action->>'op';

  if op = 'lookup' then
    select * into i from pos.staff_invitations
     where organization_id = org and outlet_id = outlet and email = mail
       and role in ('CASHIER', 'BRANCH_MANAGER', 'INVENTORY_MANAGER');
    if not found or i.requested_by = p_uid or i.state = 'revoked' then return result; end if;

    if i.state = 'reserved' and i.claimed_at is not null and i.expires_at > now() then
      if i.role = 'BRANCH_MANAGER' and not mfa then
        return '{"enroll":true}'::jsonb;
      end if;
      perform 1 from pos.staff_invitations
       where invitation_id = i.invitation_id and state = 'reserved'
         and claimed_at = i.claimed_at and expires_at > clock_timestamp()
         for update;
      if not found then return result; end if;

      insert into pos.auth_memberships(user_id, organization_id, outlet_id, role, status)
      values (p_uid, org, outlet, i.role, 'pending');

      update pos.staff_invitations
         set state = 'invited', invited_user_id = p_uid, accepted_at = clock_timestamp(), updated_at = clock_timestamp()
       where invitation_id = i.invitation_id and state = 'reserved'
         and claimed_at = i.claimed_at and expires_at > clock_timestamp();
      if not found then raise exception 'Invitation changed'; end if;

      insert into pos.staff_events(invitation_id, actor, event) values (i.invitation_id, p_uid, 'accepted');
      return '{"pending":true}'::jsonb;
    end if;

    if i.invited_user_id is distinct from p_uid or (i.role = 'BRANCH_MANAGER' and not mfa) then
      return result;
    end if;
    if i.state = 'invited' then return '{"pending":true}'::jsonb; end if;
    if i.state = 'activated' and issued > i.sessions_after and i.approved_by <> p_uid then
      staff_role := pos.resolve_active_membership(
        p_uid, p_sid, org, outlet,
        case when i.role = 'BRANCH_MANAGER' then 'aal2' when mfa then 'aal2' else 'aal1' end
      );
      if staff_role = i.role then
        return jsonb_build_object('role', staff_role, 'name', i.display_name);
      end if;
    end if;
    return result;
  end if;

  if not mfa or pos.verify_opening_owner(p_uid, p_sid, p_deadline, p_owner_proof) is distinct from 'OWNER' then
    raise exception 'Owner required';
  end if;

  if op = 'list' then
    return coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', invitation_id, 'email', email, 'name', display_name, 'role', role,
        'state', state, 'claimed', claimed_at is not null, 'expires', expires_at, 'accepted', accepted_at
      ) order by created_at)
      from pos.staff_invitations where organization_id = org and outlet_id = outlet
    ), '[]'::jsonb);
  end if;

  if op = 'add' then
    insert into pos.staff_invitations(organization_id, outlet_id, email, display_name, role, requested_by)
    values (org, outlet, lower(trim(action->>'email')), trim(action->>'name'), action->>'role', p_uid)
    returning invitation_id into i.invitation_id;
    insert into pos.staff_events(invitation_id, actor, event) values (i.invitation_id, p_uid, 'added');
    return jsonb_build_object('id', i.invitation_id);
  end if;

  select * into i from pos.staff_invitations
   where invitation_id = (action->>'id')::uuid and organization_id = org and outlet_id = outlet for update;
  if not found then raise exception 'Staff not found'; end if;

  if op = 'invite' then
    if i.state not in ('draft', 'reserved') then raise exception 'Already accepted'; end if;
    invite_code := encode(gen_random_bytes(32), 'hex');
    update pos.staff_invitations
       set state = 'reserved', invite_hash = sha256(convert_to(invite_code, 'utf8')),
           expires_at = clock_timestamp() + interval '24 hours', claimed_at = null, updated_at = clock_timestamp()
     where invitation_id = i.invitation_id;
    insert into pos.staff_events(invitation_id, actor, event) values (i.invitation_id, p_uid, 'invited');
    return jsonb_build_object('code', invite_code);
  end if;

  if op = 'cancel' then
    update pos.staff_invitations
       set state = 'revoked', invite_hash = null, sessions_after = clock_timestamp(), updated_at = clock_timestamp()
     where invitation_id = i.invitation_id;
    if i.invited_user_id is not null then
      update pos.auth_memberships set status = 'revoked', updated_at = clock_timestamp()
       where user_id = i.invited_user_id and organization_id = org and outlet_id = outlet;
    end if;
    insert into pos.staff_events(invitation_id, actor, event) values (i.invitation_id, p_uid, 'revoked');
    return '{"ok":true}'::jsonb;
  end if;

  if op = 'activate' then
    if i.state <> 'invited' or i.invited_user_id is null then raise exception 'Not accepted'; end if;
    update pos.staff_invitations
       set state = 'activated', approved_by = p_uid, sessions_after = clock_timestamp(), updated_at = clock_timestamp()
     where invitation_id = i.invitation_id;
    update pos.auth_memberships set status = 'active', updated_at = clock_timestamp()
     where user_id = i.invited_user_id and organization_id = org and outlet_id = outlet;
    insert into pos.staff_events(invitation_id, actor, event) values (i.invitation_id, p_uid, 'activated');
    return '{"ok":true}'::jsonb;
  end if;

  if op = 'deactivate' then
    update pos.staff_invitations
       set state = 'revoked', sessions_after = clock_timestamp(), updated_at = clock_timestamp()
     where invitation_id = i.invitation_id;
    if i.invited_user_id is not null then
      update pos.auth_memberships set status = 'revoked', updated_at = clock_timestamp()
       where user_id = i.invited_user_id and organization_id = org and outlet_id = outlet;
    end if;
    insert into pos.staff_events(invitation_id, actor, event) values (i.invitation_id, p_uid, 'deactivated');
    return '{"ok":true}'::jsonb;
  end if;

  if op = 'revoke' then
    update pos.staff_invitations set sessions_after = clock_timestamp(), updated_at = clock_timestamp()
     where invitation_id = i.invitation_id;
    insert into pos.staff_events(invitation_id, actor, event) values (i.invitation_id, p_uid, 'session_revoked');
    return '{"ok":true}'::jsonb;
  end if;

  raise exception 'Unknown staff operation';
end;
$$;

revoke all on function pos.staff_broker_v1(uuid,uuid,bigint,text,bytea,bytea) from public;
grant execute on function pos.staff_broker_v1(uuid,uuid,bigint,text,bytea,bytea) to paanagam_pos_runtime;
