-- Counted zero-stock registration; retain v1/v2. Install after isolated tests and release approval.
begin;
create function pos_google.register_classified_ingredients_v4(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 stamp bigint:=floor(extract(epoch from clock_timestamp()));
 ev jsonb; b pos_google.google_owner_bindings_v1%rowtype;
 cmd jsonb; a jsonb; item jsonb; manifest jsonb; legacy bytea;
 ids text[]:=array[]::text[]; names text[]:=array[]::text[]; iid text; nm text;
begin
 if payload is null or octet_length(payload)>150000 or pos_google.google_owner_proof_private_v1(
 'google-ingredient-create-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true
 then raise exception 'Invalid ingredient proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable'; end if;
 select * into b from pos_google.google_owner_bindings_v1 where session_id=sid and user_id=uid
 and google_subject=ev->>'googleSubject' and verified_at between stamp-299 and stamp and expires_at>stamp for share;
 if not found or (ev->>'createdAt')::bigint not between stamp-299 and stamp then raise exception 'Recent Google verification required'; end if;
 if not exists(select 1 from pos.checkout_candidate_documents d where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty' and d.collection_path='branches' and d.document_id='branch_valayapatty' and d.body->'active'='true'::jsonb) then raise exception 'Inactive outlet'; end if;
 cmd:=payload::jsonb; a:=cmd->'audit';
 if (jsonb_typeof(cmd)='object' and cmd-array['added','suppliers','revision','audit']='{}'::jsonb
 and cmd->'suppliers'='[]'::jsonb and jsonb_typeof(cmd->'added')='array' and jsonb_array_length(cmd->'added') between 1 and 100
 and a->'added'=cmd->'added' and a->'suppliers'='[]'::jsonb and a->'invoices'='[]'::jsonb and a->'review'='[]'::jsonb and a->'totalPaise'='0'::jsonb
 and a->>'id' ~ '^[0-9a-f]{64}$' and a->>'before' ~ '^[0-9a-f]{64}$' and a->>'after' ~ '^[0-9a-f]{64}$'
 and a->>'before'<>a->>'after' and a->>'previewDigest' ~ '^[0-9a-f]{64}$' and a->>'method'='google_session'
 and a->>'uid'=uid::text and a->>'branchId'='branch_valayapatty') is not true then raise exception 'Zero-stock registration only'; end if;
 select body into strict manifest from pos.checkout_candidate_documents d where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty'
 and d.collection_path='posInventory' and d.document_id='branch_valayapatty' and d.body->>'state'='RECONCILED_READ_ONLY' and d.body->'legacyWritesFrozen'='true'::jsonb
 and d.body->>'digest'=a->>'before' for update;
 if (select count(*) from pos.checkout_candidate_documents d where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty' and d.collection_path='ingredients')+jsonb_array_length(cmd->'added')>500 then raise exception 'Ingredient capacity'; end if;
 for item in select value from jsonb_array_elements(cmd->'added') loop
 if (item-array['id','name','unit','storageUnit','consumptionUnit','active','costStatus','category','defaultClassification','safetyStock','reorderLevel','tamilName','perishable','shelfLifeDays']='{}'::jsonb
 and item->>'id' ~ '^ing_[a-z0-9_]{1,80}$' and jsonb_typeof(item->'name')='string' and length(btrim(item->>'name')) between 1 and 120
 and item->>'unit' in ('g','kg','ml','l','nos') and item->'unit'=item->'storageUnit' and item->'unit'=item->'consumptionUnit'
 and item->>'costStatus'='UNCOSTED' and (case item->>'defaultClassification'
  when 'RAW_MATERIAL' then item->'active'='true'::jsonb and item->>'category' not in ('Packaging','Premix')
  when 'PACKAGING' then item->'active'='true'::jsonb and item->>'category'='Packaging' and item->>'unit'='nos' and item->'perishable'='false'::jsonb
  when 'SEMI_FINISHED' then item->'active'='false'::jsonb and item->>'category'='Premix' and item->>'unit' in ('g','kg','ml','l','nos')
  else false end)
 and item->'safetyStock'='0'::jsonb and item->'tamilName'='""'::jsonb
 and jsonb_typeof(item->'category')='string' and length(btrim(item->>'category')) between 1 and 100
 and jsonb_typeof(item->'reorderLevel')='number' and (item->>'reorderLevel')::numeric between 0 and 100000000
 and (item->>'unit'<>'nos' or trunc((item->>'reorderLevel')::numeric)=(item->>'reorderLevel')::numeric)
 and jsonb_typeof(item->'perishable')='boolean'
 and (case when item->'perishable'='true'::jsonb then jsonb_typeof(item->'shelfLifeDays')='number' and item->>'shelfLifeDays' ~ '^[0-9]{1,4}$' and (item->>'shelfLifeDays')::integer between 1 and 3650 else not (item?'shelfLifeDays') end)) is not true then raise exception 'Invalid ingredient fields'; end if;
 iid:=item->>'id'; nm:=regexp_replace(lower(item->>'name'),'[[:space:][:punct:]]','','g');
 if nm='' or iid=any(ids) or nm=any(names) or exists(select 1 from pos.checkout_candidate_documents d
 where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty' and d.collection_path='ingredients'
 and (d.document_id=iid or regexp_replace(lower(d.body->>'name'),'[[:space:][:punct:]]','','g')=nm)) then raise exception 'Ingredient collision'; end if;
 ids:=array_append(ids,iid); names:=array_append(names,nm);
 end loop;
 select extensions.hmac(convert_to('inventory-v1:branch_valayapatty:'||uid||':'||deadline||':'||payload,'UTF8'),material,'sha256') into strict legacy from pos.owner_broker_key where singleton;
 perform pos.inventory_import_v1(uid,deadline,payload,legacy);
 -- Inventory-import creates the master and audit. Only the verified baseline digest
 -- changes here. Existing quantity, valuation, lots, finance and opening provenance are untouched.
 update pos.checkout_candidate_documents d set body=jsonb_set(manifest,'{digest}',a->'after'),updated_at=clock_timestamp()
 where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty' and d.collection_path='posInventory'
 and d.document_id='branch_valayapatty' and d.body->>'digest'=a->>'before';
 if not found then raise exception 'Inventory changed'; end if;
 return jsonb_build_object('status','saved','id',a->>'id','count',cardinality(ids));
end $$;
revoke all on function pos_google.register_classified_ingredients_v4(uuid,uuid,bigint,text,bytea) from public,anon,authenticated;
grant execute on function pos_google.register_classified_ingredients_v4(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
