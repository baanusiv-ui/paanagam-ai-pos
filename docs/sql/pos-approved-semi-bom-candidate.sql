-- Upgrade only after pos-bom-draft-save-candidate.sql. No table or policy changes.
begin;
create or replace function pos_google.save_bom_drafts_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 stamp bigint:=floor(extract(epoch from clock_timestamp())); ev jsonb; b pos_google.google_owner_bindings_v1%rowtype;
 producer jsonb; cmd jsonb; d jsonb; l jsonb; ing jsonb; rid text; pid text; ver integer; iid text; storage text;
 ids text[]:=array[]::text[]; seen text[]; n integer:=0; qty numeric; base_qty numeric;
begin
 if payload is null or octet_length(payload)>150000 or pos_google.google_owner_proof_private_v1(
 'google-bom-draft-save-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true
 then raise exception 'Invalid BOM proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable'; end if;
 select * into b from pos_google.google_owner_bindings_v1 where session_id=sid and user_id=uid
 and google_subject=ev->>'googleSubject' and verified_at between stamp-299 and stamp and expires_at>stamp for share;
 if not found or (ev->>'createdAt')::bigint not between stamp-299 and stamp then raise exception 'Recent Google verification required'; end if;
 if not exists(select 1 from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='branches' and x.document_id='branch_valayapatty' and x.body->'active'='true'::jsonb) then raise exception 'Inactive outlet'; end if;
 cmd:=payload::jsonb;
 if (jsonb_typeof(cmd)='object' and cmd-array['requestId','drafts']='{}'::jsonb and cmd->>'requestId' ~ '^[0-9a-f]{64}$' and jsonb_typeof(cmd->'drafts')='array') is not true then raise exception 'Invalid BOM batch'; end if;
 rid:=cmd->>'requestId';
 if jsonb_array_length(cmd->'drafts') not between 1 and 100 then raise exception 'Invalid batch size'; end if;
 perform pg_advisory_xact_lock(hashtextextended('pos:paanagam:branch_valayapatty:bom-draft-v1',0));
 if exists(select 1 from pos_google.bom_draft_versions_v1 t where t.request_id=rid) then
  if (select count(*) from pos_google.bom_draft_versions_v1 t where t.request_id=rid)=jsonb_array_length(cmd->'drafts')
   and not exists(select 1 from jsonb_array_elements(cmd->'drafts') j where not exists(select 1 from pos_google.bom_draft_versions_v1 t where t.request_id=rid and t.actor=uid and t.draft=j.value))
  then return jsonb_build_object('status','already_saved','requestId',rid,'count',jsonb_array_length(cmd->'drafts')); end if;
  raise exception 'Request conflict';
 end if;
 for d in select value from jsonb_array_elements(cmd->'drafts') loop
  if (jsonb_typeof(d)='object' and d-array['productId','version','yieldPortions','lines']='{}'::jsonb and d->>'productId' ~ '^[A-Za-z0-9_-]{1,128}$'
  and jsonb_typeof(d->'version')='number' and d->>'version' ~ '^[0-9]{1,7}$' and (d->>'version')::integer between 1 and 1000000
  and jsonb_typeof(d->'yieldPortions')='number' and d->>'yieldPortions' ~ '^[0-9]{1,6}$' and (d->>'yieldPortions')::integer between 1 and 100000
  and jsonb_typeof(d->'lines')='array' and jsonb_array_length(d->'lines') between 1 and 500) is not true then raise exception 'Invalid BOM version'; end if;
  pid:=d->>'productId';ver:=(d->>'version')::integer;seen:=array[]::text[];
  if pid=any(ids) then raise exception 'Duplicate product draft'; end if;
  ids:=array_append(ids,pid);
  if (select count(*) from (
    select x.document_id from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='products' and x.document_id=pid
    union all
    select r->>'id' from pos.checkout_candidate_documents x cross join lateral jsonb_array_elements(x.body->'recipes') r where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='posInventory/branch_valayapatty/settings' and x.document_id='opening_catalog' and r->>'id'=pid
   ) p)<>1 then raise exception 'Unknown or conflicting product'; end if;
  if exists(select 1 from pos_google.bom_draft_versions_v1 t where t.product_id=pid and t.version>=ver)
   or exists(select 1 from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='bomRecipes' and x.body->>'productId'=pid and (case when x.body->>'version' ~ '^[0-9]{1,9}$' then (x.body->>'version')::integer>=ver else true end))
  then raise exception 'Recipe version not newer'; end if;
  for l in select value from jsonb_array_elements(d->'lines') loop
   n:=n+1;
   if (n<=500 and jsonb_typeof(l)='object' and l-array['ingredientId','quantity','unit']='{}'::jsonb and l->>'ingredientId' ~ '^[A-Za-z0-9_-]{1,128}$'
   and jsonb_typeof(l->'quantity')='number' and (l->>'quantity')::numeric between 0.000001 and 100000000 and scale(trim_scale((l->>'quantity')::numeric))<=6
   and l->>'unit' in ('g','kg','ml','l','nos')) is not true then raise exception 'Invalid BOM line'; end if;
   iid:=l->>'ingredientId';
   if iid=any(seen) then raise exception 'Duplicate ingredient'; end if;seen:=array_append(seen,iid);
   select x.body into strict ing from pos.checkout_candidate_documents x where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='ingredients' and x.document_id=iid for share;
   storage:=coalesce(ing->>'storageUnit',ing->>'unit');qty:=(l->>'quantity')::numeric;
   if (ing->'active'='true'::jsonb and storage in ('g','kg','ml','l','nos')) is not true then raise exception 'Active ingredient required'; end if;
   if iid=pid then raise exception 'Circular BOM'; end if;
   if ing->>'defaultClassification'='SEMI_FINISHED' or nullif(ing->>'semiFinishedRecipeId','') is not null then
    select x.body||jsonb_build_object('id',x.document_id) into strict producer from pos.checkout_candidate_documents x
     where x.organization_id='paanagam' and x.outlet_id='branch_valayapatty' and x.collection_path='bomRecipes'
     and x.body->>'targetType'='SEMI_FINISHED' and x.body->>'semiFinishedIngredientId'=iid and x.body->'approved'='true'::jsonb
     for share;
    if (ing->>'defaultClassification'='SEMI_FINISHED' and producer->>'id'=ing->>'semiFinishedRecipeId'
        and producer->>'batchSizeUnit'=storage and (producer->>'version')::integer>0 and jsonb_array_length(producer->'ingredients')>0) is not true
     then raise exception 'Invalid semi-finished mapping'; end if;
    if exists(select 1 from jsonb_array_elements(producer->'ingredients') c
     where c->>'ingredientId' in (pid,iid) or nullif(c->>'semiFinishedRecipeId','') is not null or not exists(
      select 1 from pos.checkout_candidate_documents m where m.organization_id='paanagam' and m.outlet_id='branch_valayapatty'
       and m.collection_path='ingredients' and m.document_id=c->>'ingredientId' and m.body->'active'='true'::jsonb
       and nullif(m.body->>'semiFinishedRecipeId','') is null and coalesce(m.body->>'defaultClassification','RAW_MATERIAL')='RAW_MATERIAL'))
     then raise exception 'Circular or nested BOM'; end if;
   end if;
   if storage=l->>'unit' then base_qty:=qty;
   elsif storage='g' and l->>'unit'='kg' or storage='ml' and l->>'unit'='l' then base_qty:=qty*1000;
   elsif storage='kg' and l->>'unit'='g' or storage='l' and l->>'unit'='ml' then base_qty:=qty/1000;
   else raise exception 'Incompatible storage unit'; end if;
   if base_qty<=0 or base_qty>100000000 or (storage='nos' and trunc(base_qty)<>base_qty) then raise exception 'Invalid storage quantity'; end if;
  end loop;
  insert into pos_google.bom_draft_versions_v1(product_id,version,request_id,actor,session_id,draft) values(pid,ver,rid,uid,sid,d);
 end loop;
 return jsonb_build_object('status','saved','requestId',rid,'count',cardinality(ids));
end $$;
revoke all on function pos_google.save_bom_drafts_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated;
grant execute on function pos_google.save_bom_drafts_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
