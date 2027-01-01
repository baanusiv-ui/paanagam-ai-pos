-- Candidate only: no production install. A single measured semi-finished production
-- confirmation, bound to a current Google owner, immutable inbox source and exact POS snapshot.
begin;
create function pos_google.confirm_wa_batch_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns jsonb language plpgsql strict security definer set search_path='' as $$
declare
 org constant text:='paanagam'; outlet constant text:='branch_valayapatty'; pfx constant text:='posInventory/branch_valayapatty/';
 stamp bigint:=floor(extract(epoch from clock_timestamp())); now_at timestamptz:=clock_timestamp();
 c jsonb; d jsonb; snap jsonb; ev jsonb; manifest jsonb; recipe jsonb; ingredient jsonb;
 rec jsonb; output jsonb; moves jsonb; journal jsonb; next_manifest jsonb; items jsonb; source_rows jsonb;
 row_before jsonb; row_after jsonb; path text; arr text; ref text; batch_ref text; lid text;
 raw bigint:=0; used bigint; waste bigint; overhead bigint; output_value bigint; total bigint;
 qty numeric; planned numeric; actual numeric; prepared timestamptz; expiry timestamptz; count_rows integer;
 lookup_proof bytea; binding jsonb; movement jsonb; expected_lines jsonb;
begin
 if current_setting('transaction_isolation')<>'serializable' then raise exception 'Serializable batch confirmation required'; end if;
 if octet_length(payload)>2000000 or pos_google.google_owner_proof_private_v1(
 'google-wa-batch-confirm-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true then raise exception 'Invalid batch proof';end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable';end if;
 perform 1 from pos_google.google_owner_bindings_v1 b where b.user_id=uid and b.session_id=sid and b.google_subject=ev->>'googleSubject' and b.verified_at<=stamp and b.expires_at>stamp for share;
 if not found then raise exception 'Owner binding unavailable';end if;
 perform 1 from pos.auth_memberships where user_id=uid and organization_id=org and outlet_id=outlet and role='OWNER' and status='active' for share;
 if not found then raise exception 'Inactive owner';end if;
 perform 1 from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='branches' and document_id=outlet and body->>'active'='true' for share;
 if not found then raise exception 'Inactive outlet';end if;
 c:=payload::jsonb;d:=c->'draft';ref:=d->>'key';snap:=c->'snapshot';binding:=c->'binding';
 rec:=c->'record';output:=c->'outputLot';moves:=c->'movements';journal:=c->'journal';next_manifest:=c->'afterManifest';
 if (c-array['draft','snapshot','binding','record','outputLot','movements','journal','afterManifest','changes','snapshotHash']='{}'::jsonb
 and ref~'^wa-batch-[a-f0-9]{32}$' and c->>'snapshotHash'~'^[a-f0-9]{64}$' and d->>'sourceEvidenceHash'~'^[a-f0-9]{64}$'
 and d->>'status'='PENDING_OWNER_REVIEW' and d->>'unit'='ml' and d->>'expiredOnReceipt'='false'
 and binding->>'phoneNumberId'~'^[0-9]{8,30}$' and binding->>'wabaId'~'^[0-9]{8,30}$' and binding->>'staffHash'~'^[a-f0-9]{64}$') is not true then raise exception 'Invalid batch identity';end if;
 planned:=(d->>'plannedQty')::numeric;actual:=(d->>'actualQty')::numeric;prepared:=(d->>'preparedAt')::timestamptz;expiry:=(d->>'expiresAt')::timestamptz;
 if (planned>0 and planned<=1000000 and actual>0 and actual<=planned and prepared<=(d->>'receivedAt')::timestamptz and (d->>'receivedAt')::timestamptz<=now_at
 and prepared>=now_at-interval '15 minutes' and (prepared at time zone 'Asia/Kolkata')::date=(now_at at time zone 'Asia/Kolkata')::date
 and expiry=prepared+interval '48 hours' and expiry>now_at) is not true then raise exception 'Batch time or yield unavailable';end if;
 batch_ref:='PROD-'||to_char(prepared at time zone 'Asia/Kolkata','YYYYMMDD')||'-'||ref;
 -- Recheck the same source through the narrow signed read broker, without exposing PBOS rows.
 select extensions.hmac(convert_to('wa-batch-v1:pos:paanagam:branch_valayapatty:'||uid||':'||deadline||':'||(binding->>'phoneNumberId')||':'||(binding->>'wabaId')||':'||(binding->>'staffHash'),'UTF8'),material,'sha256')
 into lookup_proof from pos.owner_broker_key where singleton;
 source_rows:=pos.wa_batch_drafts_v1(uid,deadline,binding->>'phoneNumberId',binding->>'wabaId',binding->>'staffHash',lookup_proof);
 if (select count(*) from jsonb_array_elements(source_rows) x where x->>'key'=ref and encode(sha256(convert_to(x->>'message','UTF8')),'hex')=d->>'sourceEvidenceHash' and date_trunc('milliseconds',(x->>'receivedAt')::timestamptz)=(d->>'receivedAt')::timestamptz)<>1 then raise exception 'Batch source changed or already recorded';end if;
 select body into strict manifest from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='posInventory' and document_id=outlet for update;
 if manifest is distinct from snap->'manifest' or manifest->>'state' is distinct from 'RECONCILED_READ_ONLY' or manifest->>'legacyWritesFrozen' is distinct from 'true' then raise exception 'Inventory changed';end if;
 -- Same collection snapshots as the planner. SERIALIZABLE reads detect concurrent
 -- modifications and phantoms; the manifest row serializes normal FIFO writers.
 for path,arr in select * from (values ('ingredients','ingredients'),('bomRecipes','recipes'),('products','products'),(pfx||'lots','lots'),(pfx||'finishedGoods','finished'),(pfx||'movements','movements')) v(path,arr) loop
   select coalesce(jsonb_agg(body||jsonb_build_object('id',document_id) order by document_id),'[]'::jsonb) into items from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path=path;
   if items is distinct from snap->arr then raise exception 'Batch snapshot changed: %',arr;end if;
 end loop;
 if exists(select 1 from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and ((collection_path=pfx||'productionCommands' and document_id=ref) or (collection_path='productionBatches' and document_id=ref) or (collection_path=pfx||'lots' and document_id='output-'||ref))) then raise exception 'Batch already recorded';end if;
 select body into strict recipe from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='bomRecipes' and document_id=rec->>'semiFinishedRecipeId' for share;
 select body into strict ingredient from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='ingredients' and document_id=recipe->>'semiFinishedIngredientId' for share;
 if (recipe->>'approved'='true' and recipe->>'targetType'='SEMI_FINISHED' and lower(recipe->>'name')=lower(d->>'recipeLabel') and (recipe->>'updatedAt')::timestamptz<=prepared
 and (recipe->>'version')::integer=(rec->>'recipeVersion')::integer and (recipe->>'version')::integer>0
 and lower(ingredient->>'name')='coffee decoction' and ingredient->>'defaultClassification'='SEMI_FINISHED' and ingredient->>'semiFinishedRecipeId'=recipe->>'id' and coalesce(ingredient->>'active','true')='true'
 and ingredient->>'perishable'='true' and ingredient->>'shelfLifeDays'='2' and coalesce(ingredient->>'storageUnit',ingredient->>'unit')='ml') is not true then raise exception 'Approved timed batch recipe changed';end if;
 if (select count(*) from jsonb_array_elements(snap->'recipes') r where r->>'approved'='true' and r->>'targetType'='SEMI_FINISHED' and lower(r->>'name')=lower(d->>'recipeLabel'))<>1 then raise exception 'Ambiguous recipe';end if;
 if exists(select 1 from jsonb_array_elements(snap->'movements') m where (m->>'ingredientId'=ingredient->>'id' or exists(select 1 from jsonb_array_elements(recipe->'ingredients') i where i->>'ingredientId'=m->>'ingredientId')) and ((m->>'createdAt')::timestamptz>=prepared or m->>'createdAt' is null)) then raise exception 'Intervening stock movement';end if;
 if (jsonb_typeof(c->'changes')='array' and jsonb_array_length(c->'changes') between 1 and 400 and jsonb_typeof(moves)='array' and jsonb_array_length(moves) between 2 and 450) is not true then raise exception 'Invalid batch effects';end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(c->'changes') x)<>jsonb_array_length(c->'changes') or (select count(distinct x->>'id') from jsonb_array_elements(moves) x)<>jsonb_array_length(moves) then raise exception 'Duplicate effects';end if;
 for row_after in select value from jsonb_array_elements(c->'changes') loop
   lid:=row_after->>'id';
   select body into strict row_before from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path=pfx||'lots' and document_id=lid for update;
   qty:=(row_before->>'remainingQty')::numeric-(row_after->>'remainingQty')::numeric;
   used:=(row_before->>'remainingInvoiceValuePaise')::bigint-(row_after->>'remainingInvoiceValuePaise')::bigint;
   if (row_before->>'id'=lid and row_before->>'branchId'=outlet and row_before->>'sourceType' in ('PURCHASE','OPENING') and coalesce(row_before->>'status','ACTIVE')='ACTIVE'
   and (row_before->>'receivedAt')::timestamptz<=prepared and (row_before->>'expiryDate' is null or (row_before->>'expiryDate')::date>=(prepared at time zone 'Asia/Kolkata')::date) and (row_before->>'expiresAt' is null or (row_before->>'expiresAt')::timestamptz>prepared)
   and (row_before-array['remainingQty','remainingInvoiceValuePaise'])=(row_after-array['remainingQty','remainingInvoiceValuePaise'])
   and qty>0 and used>=0 and (row_after->>'remainingQty')::numeric>=0 and (row_after->>'remainingInvoiceValuePaise')::bigint>=0
   and exists(select 1 from jsonb_array_elements(recipe->'ingredients') i where i->>'ingredientId'=row_before->>'ingredientId')) is not true then raise exception 'Invalid raw lot consumption';end if;
   if (select coalesce(sum(-(m->>'qtyDeltaBase')::numeric),0) from jsonb_array_elements(moves) m where m->>'movementType'='PRODUCTION_CONSUME' and m->>'batchId'=lid and m->>'ingredientId'=row_before->>'ingredientId')<>qty
   or (select coalesce(sum((m->>'totalCostPaise')::bigint),0) from jsonb_array_elements(moves) m where m->>'movementType'='PRODUCTION_CONSUME' and m->>'batchId'=lid and m->>'ingredientId'=row_before->>'ingredientId')<>used then raise exception 'FIFO effects do not reconcile';end if;
   raw:=raw+used;
 end loop;
 overhead:=(rec->>'overheadCostPaise')::bigint;waste:=(rec->>'wastageCostPaise')::bigint;total:=raw+overhead;output_value:=total-waste;
 if (raw>0 and overhead>=0 and waste>=0 and output_value>0 and waste=round(total*(planned-actual)/planned)
 and rec->>'id'=ref and rec->>'batchNumber'=batch_ref and rec->>'targetType'='SEMI_FINISHED' and rec->>'branchId'=outlet and rec->>'status'='COMPLETED'
 and rec->>'createdByUid'=uid::text and (rec->>'createdAt')::timestamptz=prepared and (rec->>'expiresAt')::timestamptz=expiry
 and rec->>'semiFinishedIngredientId'=ingredient->>'id' and rec->>'unit'='ml' and (rec->>'plannedQtyBase')::numeric=planned and (rec->>'actualYieldQtyBase')::numeric=actual and (rec->>'wastageQtyBase')::numeric=planned-actual
 and (rec->>'rawMaterialCostPaise')::bigint=raw and (rec->>'actualTotalCostPaise')::bigint=total and (rec->>'expiryDate')::date=(expiry at time zone 'Asia/Kolkata')::date and abs((rec->>'unitCostPaise')::numeric*actual-output_value)<0.0001
 and output->>'id'='output-'||ref and output->>'branchId'=outlet and output->>'ingredientId'=ingredient->>'id' and output->>'sourceType'='PRODUCTION' and output->>'productionBatchId'=ref and output->>'status'='ACTIVE'
 and output->>'supplierId'='INTERNAL_KITCHEN' and output->>'batchCode'=batch_ref and output->>'idempotencyKey'='PROD_OUTPUT:'||ref
 and (output->>'initialQty')::numeric=actual and (output->>'remainingQty')::numeric=actual and (output->>'originalInvoiceTotalPaise')::bigint=output_value and (output->>'remainingInvoiceValuePaise')::bigint=output_value
 and (output->>'receivedAt')::timestamptz=prepared and (output->>'expiresAt')::timestamptz=expiry and (output->>'expiryDate')::date=(expiry at time zone 'Asia/Kolkata')::date
 and abs((output->>'unitCostPaise')::numeric*actual-output_value)<0.0001 and (output->>'unitCostMicroPaise')::bigint=round((output->>'unitCostPaise')::numeric*10000)
 and (next_manifest-array['digest','lotCount','valuePaise'])=(manifest-array['digest','lotCount','valuePaise']) and next_manifest->>'digest'~'^[a-f0-9]{64}$'
 and (next_manifest->>'lotCount')::integer=(manifest->>'lotCount')::integer+1 and (next_manifest->>'valuePaise')::bigint=(manifest->>'valuePaise')::bigint-raw+output_value) is not true then raise exception 'Production valuation mismatch';end if;
 for movement in select value from jsonb_array_elements(moves) loop
   if (movement->>'branchId'=outlet and movement->>'actorUid'=uid::text and movement->>'referenceId'=batch_ref and (movement->>'createdAt')::timestamptz=prepared and
     ((movement->>'movementType'='PRODUCTION_CONSUME' and movement->>'id'~('^prod-'||ref||'-[0-9]+$') and (movement->>'qtyDeltaBase')::numeric<0 and (movement->>'totalCostPaise')::bigint>=0
       and exists(select 1 from jsonb_array_elements(c->'changes') x where x->>'id'=movement->>'batchId' and x->>'ingredientId'=movement->>'ingredientId'))
      or (movement->>'movementType'='PRODUCTION_OUTPUT' and movement->>'id'='prod-output-'||ref and movement->>'idempotencyKey'='PROD_OUTPUT:'||ref and movement->>'batchId'='output-'||ref and movement->>'ingredientId'=ingredient->>'id' and (movement->>'qtyDeltaBase')::numeric=actual and (movement->>'totalCostPaise')::bigint=output_value))) is not true then raise exception 'Invalid production movement';end if;
 end loop;
 if (select count(*) from jsonb_array_elements(moves) m where m->>'movementType'='PRODUCTION_OUTPUT')<>1 then raise exception 'Missing output movement';end if;
 -- Allowed journal accounts only, exact signed balances, no sales or cash accounts.
 select jsonb_agg(jsonb_build_array(code,debit,credit) order by code) into expected_lines from (values ('1210',output_value,0::bigint),('5100',waste,0::bigint),('1200',0::bigint,raw),('6350',0::bigint,overhead)) v(code,debit,credit) where debit+credit>0;
 if (journal->>'id'='je_prod_'||ref and journal->>'branchId'=outlet and journal->>'referenceId'=batch_ref and journal->>'postedBy'=uid::text and (journal->>'date')::timestamptz=prepared and (journal->>'createdAt')::timestamptz=prepared
 and (journal->>'totalDebitPaise')::bigint=total and (journal->>'totalCreditPaise')::bigint=total
 and (select jsonb_agg(jsonb_build_array(l->>'accountCode',(l->>'debitPaise')::bigint,(l->>'creditPaise')::bigint) order by l->>'accountCode') from jsonb_array_elements(journal->'lines') l)=expected_lines) is not true then raise exception 'Production journal mismatch';end if;
 -- No writes before the complete plan is checked; one transaction including the acknowledgement.
 for row_after in select value from jsonb_array_elements(c->'changes') loop
   update pos.checkout_candidate_documents set body=row_after,updated_at=now_at where organization_id=org and outlet_id=outlet and collection_path=pfx||'lots' and document_id=row_after->>'id';
   get diagnostics count_rows=row_count;if count_rows<>1 then raise exception 'Raw lot write conflict';end if;
 end loop;
 insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values
 (org,outlet,pfx||'lots',output->>'id',output),(org,outlet,'productionBatches',ref,rec),(org,outlet,pfx||'journals',journal->>'id',journal),
 (org,outlet,pfx||'productionCommands',ref,jsonb_build_object('actorUid',uid,'productionId',ref,'hash',c->>'snapshotHash','source','WHATSAPP','sourceEvidenceHash',d->>'sourceEvidenceHash','createdAt',now_at,'preparedAt',prepared,'sessionId',sid));
 for movement in select value from jsonb_array_elements(moves) loop
   insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values(org,outlet,pfx||'movements',movement->>'id',movement);
 end loop;
 update pos.checkout_candidate_documents set body=next_manifest,updated_at=now_at where organization_id=org and outlet_id=outlet and collection_path='posInventory' and document_id=outlet;
 return jsonb_build_object('status','saved','key',ref,'snapshotHash',c->>'snapshotHash');
end $$;
revoke all on function pos_google.confirm_wa_batch_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.confirm_wa_batch_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
