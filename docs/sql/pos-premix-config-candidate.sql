-- Isolated review only. Append owner drafts, never activate a recipe or post inventory.
begin;
create function pos_google.save_premix_config_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 stamp bigint:=floor(extract(epoch from clock_timestamp())); ev jsonb; b pos_google.google_owner_bindings_v1%rowtype;
 cmd jsonb; d jsonb; l jsonb; ing jsonb; rid text; pid text; ver integer; iid text; storage text;
 ids text[]:=array[]::text[]; seen text[]; n integer:=0; qty numeric; base_qty numeric;
begin
 if payload is null or octet_length(payload)>150000 or pos_google.google_owner_proof_private_v1(
 'google-premix-config-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true
 then raise exception 'Invalid BOM proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable'; end if;
 select * into b from pos_google.google_owner_bindings_v1 where session_id=sid and user_id=uid
 and google_subject=ev->>'googleSubject' and verified_at between stamp-299 and stamp and expires_at>stamp for share;
 if not found or (ev->>'createdAt')::bigint not between stamp-299 and stamp then raise exception 'Recent Google verification required'; end if;
 if not exists(select 1 from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='branches' and x.document_id='branch_valayapatty' and x.body->'active'='true'::jsonb) then raise exception 'Inactive outlet'; end if;

 d:=payload::jsonb;
 pid:=d->>'outputId'; ver:=(d->>'version')::integer;
 if (pid ~ '^[A-Za-z0-9_-]{1,128}$' and ver between 1 and 1000000
  and d->>'unit' in ('g','kg','ml','l','nos') and (d->>'shelfLifeDays')::integer between 1 and 3650
  and (d->>'expectedYieldQty')::numeric between 0.000001 and 100000000
  and (d->>'batchSizeQty')::numeric between 0.000001 and 100000000
  and jsonb_array_length(d->'lines') between 1 and 100) is not true then raise exception 'Invalid recipe'; end if;
 perform pg_advisory_xact_lock(hashtextextended('pos:paanagam:branch_valayapatty:bom-draft-v1',0));
 select x.body into strict ing from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='ingredients' and x.document_id=pid for share;
 if (ing->>'defaultClassification'='SEMI_FINISHED' and coalesce(ing->>'storageUnit',ing->>'unit')=d->>'unit') is not true then raise exception 'Invalid output'; end if;
 if exists(select 1 from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and
  ((x.collection_path='bomRecipes' and x.body->>'semiFinishedIngredientId'=pid and (x.body->>'version')::integer>=ver)
  or (x.collection_path='posInventory/branch_valayapatty/settings' and x.body->'config'->>'outputId'=pid and (x.body->'config'->>'version')::integer>=ver)))
 then raise exception 'Stale recipe version'; end if;
 seen:=array[pid];
 for l in select value from jsonb_array_elements(d->'lines') loop
   n:=n+1;
   if (n<=500 and jsonb_typeof(l)='object' and l-array['ingredientId','quantity','unit']='{}'::jsonb and l->>'ingredientId' ~ '^[A-Za-z0-9_-]{1,128}$'
   and jsonb_typeof(l->'quantity')='number' and (l->>'quantity')::numeric between 0.000001 and 100000000 and scale(trim_scale((l->>'quantity')::numeric))<=6
   and l->>'unit' in ('g','kg','ml','l','nos')) is not true then raise exception 'Invalid BOM line'; end if;
   iid:=l->>'ingredientId';
   if iid=any(seen) then raise exception 'Duplicate ingredient'; end if;seen:=array_append(seen,iid);
   select x.body into strict ing from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='ingredients' and x.document_id=iid for share;
   storage:=coalesce(ing->>'storageUnit',ing->>'unit');qty:=(l->>'quantity')::numeric;
   if (ing->'active'='true'::jsonb and coalesce(ing->>'defaultClassification','RAW_MATERIAL')='RAW_MATERIAL' and nullif(ing->>'semiFinishedRecipeId','') is null and storage in ('g','kg','ml','l','nos')) is not true then raise exception 'Active raw ingredient required'; end if;
   if storage=l->>'unit' then base_qty:=qty;
   elsif storage='g' and l->>'unit'='kg' or storage='ml' and l->>'unit'='l' then base_qty:=qty*1000;
   elsif storage='kg' and l->>'unit'='g' or storage='l' and l->>'unit'='ml' then base_qty:=qty/1000;
   else raise exception 'Incompatible storage unit'; end if;
   if base_qty<=0 or base_qty>100000000 or (storage='nos' and trunc(base_qty)<>base_qty) then raise exception 'Invalid storage quantity'; end if;

 end loop;
 -- Share the existing owner review and immutable decision history.
 insert into pos_google.bom_draft_versions_v1(product_id,version,request_id,actor,session_id,draft)
 values(pid,ver,encode(sha256(convert_to(payload,'UTF8')),'hex'),uid,sid,
   d||jsonb_build_object('productId',pid,'targetType','SEMI_FINISHED'));
 insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body)
 values('paanagam','branch_valayapatty','posInventory/branch_valayapatty/settings','premix_draft_'||pid||'_'||ver,
 jsonb_build_object('config',d,'approved',false,'actor',uid,'createdAt',clock_timestamp()));
 return jsonb_build_object('status','saved','version',ver);
end $$;
revoke all on function pos_google.save_premix_config_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated;
grant execute on function pos_google.save_premix_config_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
