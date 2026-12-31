begin;
create function pos_google.cashier_drafts_v1(uid uuid,sid uuid,deadline bigint,lookup_proof bytea,payload text,signature bytea)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare
 a jsonb; addr text; label_name text; new_id uuid;
begin
 if uid is null or sid is null or deadline is null or payload is null or length(payload)>1024
 or pos_google.verify_google_owner_v1(uid,sid,deadline,lookup_proof) is distinct from 'OWNER'
 or pos_google.google_owner_proof_private_v1('cashier-draft-v1:pos:'||uid||':'||sid||':'||deadline||':'||payload,deadline,signature) is not true
 then raise exception 'Owner verification required'; end if;
 a:=payload::jsonb;
 if a='{"op":"list"}'::jsonb then
  return coalesce((select jsonb_agg(jsonb_build_object('id',invitation_id,'name',display_name,'email',email,'role',role,'state',state,'expires',expires_at,'claimed',claimed_at is not null) order by created_at)
    from pos.staff_invitations where organization_id='paanagam' and outlet_id='branch_valayapatty' and role='CASHIER'),'[]'::jsonb);
 end if;
 addr:=lower(trim(a->>'email')); label_name:=trim(a->>'name');
 if a->>'op' is distinct from 'add' or a->>'role' is distinct from 'CASHIER'
 or addr is null or length(addr)>254 or addr !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
 or label_name is null or length(label_name) not between 1 and 100 or label_name ~ '[[:cntrl:]]'
 or exists(select from auth.users u where lower(u.email)=addr and (u.id=uid or exists(select from pos.auth_memberships m where m.user_id=u.id and m.organization_id='paanagam' and m.outlet_id='branch_valayapatty')))
 then raise exception 'Invalid cashier'; end if;
 insert into pos.staff_invitations(invitation_id,organization_id,outlet_id,email,display_name,role,requested_by,state)
 values(gen_random_uuid(),'paanagam','branch_valayapatty',addr,label_name,'CASHIER',uid,'reserved')
 on conflict(organization_id,outlet_id,email) do nothing returning invitation_id into new_id;
 if new_id is null then return '{"duplicate":true}'::jsonb; end if;
 insert into pos.staff_events(invitation_id,actor,event) values(new_id,uid,'add');
 return '{"saved":true}'::jsonb;
end $$;
revoke all on function pos_google.cashier_drafts_v1(uuid,uuid,bigint,bytea,text,bytea) from public,anon,authenticated;
grant execute on function pos_google.cashier_drafts_v1(uuid,uuid,bigint,bytea,text,bytea) to paanagam_pos_runtime;
commit;