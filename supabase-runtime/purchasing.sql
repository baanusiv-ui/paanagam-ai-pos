begin;
create or replace function pos.append_purchase_v1(actor uuid, deadline bigint, payload text, proof bytea)
returns integer language plpgsql security definer set search_path='' as $$
declare
 outlet constant text := 'branch_valayapatty';
 org constant text := 'paanagam';
 expected bytea;
 stamp bigint := floor(extract(epoch from clock_timestamp()));
 cmd jsonb := payload::jsonb;
 item jsonb := cmd->'item';
 op text := cmd->>'op';
 actor_role text;
 doc jsonb;
 rev integer;
 idx integer;
begin
 select extensions.hmac(convert_to('purchase-v1:pos:paanagam:branch_valayapatty:'||actor||':'||deadline||':'||payload,'UTF8'),material,'sha256')
 into expected from pos.owner_broker_key where singleton;
 if proof is null or expected is null or sha256(expected)<>sha256(proof) or deadline<=stamp or deadline>stamp+30 then
  raise exception 'Invalid purchasing signature';
 end if;
 select role into strict actor_role from pos.auth_memberships where user_id=actor and organization_id=org
  and outlet_id=outlet and status='active' and role in ('OWNER','BRANCH_MANAGER','INVENTORY_MANAGER') for share;
 if not exists(select from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet
  and collection_path='posInventory' and document_id=outlet and body->>'state'='RECONCILED_READ_ONLY')
 then raise exception 'Opening approval required'; end if;
 insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body)
 values(org,outlet,'posProcurement',outlet,'{"suppliers":[],"purchaseOrders":[],"revision":0}'::jsonb) on conflict do nothing;
 select body into strict doc from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet
 and collection_path='posProcurement' and document_id=outlet for update;
 rev:=coalesce((doc->>'revision')::integer,0);
 if rev is distinct from (cmd->>'revision')::integer then raise exception 'Stale purchase order'; end if;
 if op='supplier' and actor_role in ('OWNER','BRANCH_MANAGER') and length(trim(item->>'name'))>0 then
  doc:=jsonb_insert(doc,'{suppliers,-1}',item,true);
 elsif op='submit' and item->>'createdByUid'=actor::text and item->>'branchId'=outlet and item->>'status'='SUBMITTED'
  and not (item ? 'approvedByUid') and jsonb_array_length(item->'items')>0 then
  doc:=jsonb_insert(doc,'{purchaseOrders,-1}',item,true);
 elsif op in ('approve','order','cancel') and actor_role in ('OWNER','BRANCH_MANAGER') then
  select (n-1)::integer into strict idx from jsonb_array_elements(doc->'purchaseOrders') with ordinality a(v,n)
    where v->>'id'=item->>'id' and v->>'branchId'=outlet and
    (v-'status'-'updatedAt'-'approvedByUid'-'cancellationReason')=(item-'status'-'updatedAt'-'approvedByUid'-'cancellationReason')
    and ((op='approve' and v->>'status'='SUBMITTED' and v->>'createdByUid'<>actor::text and item->>'approvedByUid'=actor::text and item->>'status'='APPROVED')
     or (op='order' and v->>'status'='APPROVED' and item->>'status'='ORDERED' and item->>'approvedByUid'=v->>'approvedByUid')
     or (op='cancel' and v->>'status' in ('SUBMITTED','APPROVED') and item->>'status'='CANCELLED'));
  doc:=jsonb_set(doc,array['purchaseOrders',idx::text],item);
 else raise exception 'Unsupported purchase action'; end if;
 doc:=jsonb_set(doc,'{revision}',to_jsonb(rev+1));
 doc:=jsonb_set(doc,'{history}',coalesce(doc->'history','[]'::jsonb)||jsonb_build_object('by',actor,'at',clock_timestamp(),'action',op,'id',item->>'id'));
 update pos.checkout_candidate_documents set body=doc,updated_at=clock_timestamp()
 where organization_id=org and outlet_id=outlet and collection_path='posProcurement' and document_id=outlet;
 return rev+1;
end $$;
revoke all on function pos.append_purchase_v1(uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos.append_purchase_v1(uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
