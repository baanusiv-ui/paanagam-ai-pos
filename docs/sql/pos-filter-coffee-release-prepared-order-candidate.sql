-- Candidate v2: exact first coffee batch with separately identified prepared unpaid cups.
-- Existing immutable release audit still enforces a single initial release.
begin;
create function pos_google.confirm_filter_coffee_release_v2(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 org constant text:='paanagam'; outlet constant text:='branch_valayapatty'; prefix constant text:='posInventory/branch_valayapatty/';
 pid constant text:='prod_filter_kaapi'; iid constant text:='ing_coffee_decoction'; sr constant text:='rec_sf_coffee_decoction_v1'; dr constant text:='rec_filter_kaapi_v1';
 stamp bigint:=floor(extract(epoch from clock_timestamp())); now_at timestamptz:=clock_timestamp();
 ev jsonb; cmd jsonb; inp jsonb; manifest jsonb; newmanifest jsonb; product jsonb; newproduct jsonb; ingredient jsonb; brew jsonb; drink jsonb;
 change jsonb; oldlot jsonb; newlot jsonb; movement jsonb; journal jsonb; output jsonb; production jsonb; prior pos_google.filter_coffee_release_audit_v1%rowtype;
 rid text; prodid text; outid text; bid text; lid text; rawid text; prepared timestamptz; expiry timestamptz; prepday date;
 powder numeric; water numeric; actual numeric; planned numeric; pending_count integer; bulk numeric; powder_sum numeric:=0; water_sum numeric:=0; used numeric; allocated bigint; rawcost bigint:=0; net bigint; waste bigint;
 seen text[]:=array[]::text[]; moves_seen text[]:=array[]::text[]; mv_count integer:=0; result jsonb;
begin
 if payload is null or octet_length(payload)>300000 or pos_google.google_owner_proof_private_v1(
  'google-filter-coffee-release-v2:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true then raise exception 'Invalid coffee release proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable'; end if;
 perform 1 from pos_google.google_owner_bindings_v1 b where b.user_id=uid and b.session_id=sid and b.google_subject=ev->>'googleSubject' and b.verified_at between stamp-299 and stamp and b.expires_at>stamp for share;
 if not found or (ev->>'createdAt')::bigint not between stamp-299 and stamp then raise exception 'Recent Google verification required'; end if;
 perform 1 from pos.auth_memberships where user_id=uid and organization_id=org and outlet_id=outlet and role='OWNER' and status='active' for share;
 if not found then raise exception 'Inactive owner'; end if;
 perform 1 from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='branches' and document_id=outlet and body->>'active'='true' for share;
 if not found then raise exception 'Inactive outlet';end if;
 cmd:=payload::jsonb;rid:=cmd->>'requestId';inp:=cmd->'input';
 if (jsonb_typeof(cmd)='object' and cmd-array['requestId','input','beforeManifest','afterManifest','beforeProduct','afterProduct','ingredient','batchRecipe','drinkRecipe','rawChanges','production','outputLot','movements','journal','portions']='{}'::jsonb
  and rid ~ '^[0-9a-f]{48}$' and jsonb_typeof(inp)='object' and inp-array['powderGrams','waterMl','actualYieldMl','preparedAt','refrigerated','rawNotAlreadyDeducted','allOutputAccountedFor','preparedUnbilledCups','remainingDecoctionMl','publishWeb']='{}'::jsonb
  and inp->'refrigerated'='true'::jsonb and inp->'rawNotAlreadyDeducted'='true'::jsonb and inp->'allOutputAccountedFor'='true'::jsonb and jsonb_typeof(inp->'preparedUnbilledCups')='number' and jsonb_typeof(inp->'remainingDecoctionMl')='number' and jsonb_typeof(inp->'publishWeb')='boolean'
  and jsonb_typeof(inp->'powderGrams')='number' and jsonb_typeof(inp->'waterMl')='number' and jsonb_typeof(inp->'actualYieldMl')='number'
  and inp->>'preparedAt' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$') is not true then raise exception 'Invalid coffee release input';end if;
 powder:=(inp->>'powderGrams')::numeric;water:=(inp->>'waterMl')::numeric;actual:=(inp->>'actualYieldMl')::numeric;planned:=round(powder*3.2,6);
 pending_count:=(inp->>'preparedUnbilledCups')::integer;bulk:=(inp->>'remainingDecoctionMl')::numeric;
 if (pending_count between 1 and 50 and (inp->>'preparedUnbilledCups')::numeric=pending_count and bulk>=0 and scale(trim_scale(bulk))<=6 and actual=bulk+20*pending_count and jsonb_typeof(cmd->'portions')='number' and (cmd->>'portions')::numeric>=pending_count) is not true then raise exception 'Invalid prepared unpaid coffee order';end if;
 prepared:=(inp->>'preparedAt')::timestamptz;expiry:=prepared+interval '48 hours';prepday:=(prepared at time zone 'Asia/Kolkata')::date;
 if powder<=0 or powder>100000 or water<>powder*5 or water>100000 or actual<=0 or actual>planned or scale(trim_scale(powder))>6 or scale(trim_scale(water))>6 or scale(trim_scale(actual))>6
  or prepared>now_at or prepared<now_at-interval '24 hours' or prepday<>(now_at at time zone 'Asia/Kolkata')::date or expiry<=now_at then raise exception 'Invalid prepared batch or expiry';end if;
 prodid:='coffee_'||rid;outid:='output-'||prodid;bid:='PROD-'||to_char(prepday,'YYYYMMDD')||'-'||prodid;
 select body into strict manifest from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='posInventory' and document_id=outlet for update;
 select * into prior from pos_google.filter_coffee_release_audit_v1 t where t.request_id=rid;
 if found then
  if prior.actor=uid and prior.payload_hash=encode(sha256(convert_to(payload,'UTF8')),'hex') then return prior.result;end if;
  raise exception 'Release request conflict';
 end if;
 if exists(select 1 from pos_google.filter_coffee_release_audit_v1) then raise exception 'Initial coffee release already recorded';end if;
 if manifest is distinct from cmd->'beforeManifest' or manifest->>'state' is distinct from 'RECONCILED_READ_ONLY' or manifest->>'legacyWritesFrozen' is distinct from 'true' then raise exception 'Inventory changed';end if;
 select body into strict product from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='products' and document_id=pid for update;
 newproduct:=cmd->'afterProduct';
 if (product=cmd->'beforeProduct' and product->>'id'=pid and lower(trim(product->>'name'))='filter coffee' and product->'available'='false'::jsonb and nullif(product->>'recipeId','') is null and product->>'productType'='RECIPE' and (product->>'pricePaise')::integer=2000
  and newproduct=product||jsonb_build_object('recipeId',dr,'available',true,'isPublic',inp->'publishWeb')) is not true then raise exception 'Product changed or price mismatch';end if;
 if exists(select 1 from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and ((collection_path='ingredients' and (document_id=iid or lower(trim(body->>'name'))='coffee decoction')) or
  (collection_path='bomRecipes' and (document_id in (sr,dr) or body->>'productId' in (iid,pid) or body->>'semiFinishedIngredientId'=iid)) or (collection_path=prefix||'lots' and body->>'ingredientId'=iid))) then raise exception 'Coffee mapping already exists';end if;
 if exists(select 1 from pos.checkout_candidate_documents t where t.organization_id=org and t.outlet_id=outlet and t.collection_path=prefix||'settings' and t.document_id='display_menu' and t.body->'hiddenProductIds' ? pid) then raise exception 'Owner menu hidden';end if;
 ingredient:=cmd->'ingredient';brew:=cmd->'batchRecipe';drink:=cmd->'drinkRecipe';
 if (ingredient->>'id'=iid and ingredient->>'name'='Coffee Decoction' and ingredient->>'unit'='ml' and ingredient->>'storageUnit'='ml' and ingredient->>'defaultClassification'='SEMI_FINISHED'
  and ingredient->'active'='true'::jsonb and ingredient->'perishable'='true'::jsonb and ingredient->'shelfLifeDays'='2'::jsonb and ingredient->>'semiFinishedRecipeId'=sr
  and brew->>'id'=sr and brew->>'productId'=iid and brew->>'targetType'='SEMI_FINISHED' and brew->>'semiFinishedIngredientId'=iid and brew->'version'='1'::jsonb and brew->'approved'='true'::jsonb
  and brew->'batchSizeQty'='800'::jsonb and brew->'expectedYieldQty'='800'::jsonb and brew->>'batchSizeUnit'='ml' and brew->'yieldPortions'='1'::jsonb and brew->'packagingCostPaise'='0'::jsonb and brew->'energyAllocationPaise'='0'::jsonb
  and brew->'ingredients'=jsonb_build_array(jsonb_build_object('ingredientId','ing_coffee_powder','qtyPerBatch',250,'unit','g','prepLossPercent',0,'cookLossPercent',0),jsonb_build_object('ingredientId','ing_water','qtyPerBatch',1250,'unit','ml','prepLossPercent',0,'cookLossPercent',0))
  and drink->>'id'=dr and drink->>'productId'=pid and drink->>'targetType'='FINISHED_PRODUCT' and drink->'version'='1'::jsonb and drink->'approved'='true'::jsonb and drink->'yieldPortions'='1'::jsonb and drink->'packagingCostPaise'='0'::jsonb and drink->'energyAllocationPaise'='0'::jsonb
  and drink->'ingredients'=jsonb_build_array(jsonb_build_object('ingredientId',iid,'qtyPerBatch',20,'unit','ml','prepLossPercent',0,'cookLossPercent',0,'lineType','SEMI_FINISHED','semiFinishedRecipeId',sr),jsonb_build_object('ingredientId','ing_milk','qtyPerBatch',70,'unit','ml','prepLossPercent',0,'cookLossPercent',0),jsonb_build_object('ingredientId','ing_sugar','qtyPerBatch',5,'unit','g','prepLossPercent',0,'cookLossPercent',0))) is not true then raise exception 'Unapproved coffee specification';end if;
 if (jsonb_typeof(cmd->'rawChanges')='array' and jsonb_array_length(cmd->'rawChanges') between 2 and 100 and jsonb_typeof(cmd->'movements')='array' and jsonb_array_length(cmd->'movements')=jsonb_array_length(cmd->'rawChanges')+1) is not true then raise exception 'Invalid raw allocation';end if;
 for change in select value from jsonb_array_elements(cmd->'rawChanges') loop
  lid:=change->'before'->>'id';if lid is null or lid !~ '^[A-Za-z0-9_-]{1,128}$' or lid=any(seen) then raise exception 'Duplicate raw lot';end if;seen:=array_append(seen,lid);
  select body into strict oldlot from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path=prefix||'lots' and document_id=lid for update;
  newlot:=change->'after';rawid:=oldlot->>'ingredientId';
  used:=(oldlot->>'remainingQty')::numeric-(newlot->>'remainingQty')::numeric;
  allocated:=(oldlot->>'remainingInvoiceValuePaise')::bigint-(newlot->>'remainingInvoiceValuePaise')::bigint;
  if (oldlot=change->'before' and oldlot->>'branchId'=outlet and oldlot->>'id'=lid and rawid in ('ing_coffee_powder','ing_water') and coalesce(oldlot->>'status','ACTIVE')='ACTIVE'
   and oldlot->>'sourceType' in ('PURCHASE','OPENING') and (oldlot->>'receivedAt')::timestamptz<=prepared and (oldlot->>'expiryDate' is null or (oldlot->>'expiryDate')::date>=prepday) and (oldlot->>'expiresAt' is null or (oldlot->>'expiresAt')::timestamptz>prepared)
   and used>0 and (newlot->>'remainingQty')::numeric>=0 and (newlot->>'remainingInvoiceValuePaise')::bigint>=0 and allocated>=0
   and (newlot-array['remainingQty','remainingInvoiceValuePaise'])=(oldlot-array['remainingQty','remainingInvoiceValuePaise'])
   and allocated=case when (newlot->>'remainingQty')::numeric=0 then (oldlot->>'remainingInvoiceValuePaise')::bigint else round(used*(oldlot->>'unitCostPaise')::numeric)::bigint end) is not true then raise exception 'Raw FIFO lot changed';end if;
  if rawid='ing_coffee_powder' then powder_sum:=powder_sum+used;else water_sum:=water_sum+used;end if;rawcost:=rawcost+allocated;
  if (select count(*) from jsonb_array_elements(cmd->'movements') m where m->>'movementType'='PRODUCTION_CONSUME' and m->>'batchId'=lid and m->>'ingredientId'=rawid and (m->>'qtyDeltaBase')::numeric=-used and (m->>'totalCostPaise')::bigint=allocated)<>1 then raise exception 'Raw movement mismatch';end if;
 end loop;
 if powder_sum<>powder or water_sum<>water or rawcost<=0 then raise exception 'Raw quantity or valuation mismatch';end if;
 waste:=round(rawcost*(planned-actual)/planned)::bigint;net:=rawcost-waste;production:=cmd->'production';output:=cmd->'outputLot';journal:=cmd->'journal';newmanifest:=cmd->'afterManifest';
 if (net>0 and production->>'id'=prodid and production->>'branchId'=outlet and production->>'batchNumber'=bid and production->>'targetType'='SEMI_FINISHED' and production->>'semiFinishedRecipeId'=sr and production->>'semiFinishedIngredientId'=iid and production->'recipeVersion'='1'::jsonb
  and production->>'status'='COMPLETED' and production->>'unit'='ml' and (production->>'plannedQtyBase')::numeric=planned and (production->>'actualYieldQtyBase')::numeric=actual and (production->>'wastageQtyBase')::numeric=planned-actual
  and (production->>'rawMaterialCostPaise')::bigint=rawcost and production->'overheadCostPaise'='0'::jsonb and (production->>'actualTotalCostPaise')::bigint=rawcost and (production->>'wastageCostPaise')::bigint=waste and abs((production->>'unitCostPaise')::numeric-net/actual)<0.0001
  and (production->>'pendingPreparedCoffeeCups')::numeric=pending_count and (production->>'measuredBulkMl')::numeric=bulk
  and (production->>'createdAt')::timestamptz=prepared and (production->>'expiresAt')::timestamptz=expiry and (production->>'expiryDate')::date=(expiry at time zone 'Asia/Kolkata')::date and production->>'createdByUid'=uid::text
  and output->>'id'=outid and output->>'branchId'=outlet and output->>'ingredientId'=iid and output->>'batchCode'=bid and output->>'supplierId'='INTERNAL_KITCHEN' and output->>'sourceType'='PRODUCTION' and output->>'status'='ACTIVE' and output->>'productionBatchId'=prodid
  and (output->>'initialQty')::numeric=actual and (output->>'remainingQty')::numeric=actual and (output->>'originalInvoiceTotalPaise')::bigint=net and (output->>'remainingInvoiceValuePaise')::bigint=net and abs((output->>'unitCostPaise')::numeric-net/actual)<0.0001 AND (output->>'unitCostMicroPaise')::bigint=round(net/actual*10000)::bigint
  and (output->>'receivedAt')::timestamptz=prepared and (output->>'expiresAt')::timestamptz=expiry and output->>'expiryDate'=production->>'expiryDate' and output->>'idempotencyKey'='PROD_OUTPUT:'||prodid
  and journal->>'id'='je_prod_'||prodid and journal->>'branchId'=outlet and journal->>'referenceId'=bid and journal->>'postedBy'=uid::text and (journal->>'totalDebitPaise')::bigint=rawcost and (journal->>'totalCreditPaise')::bigint=rawcost
  and (newmanifest-array['digest','lotCount','valuePaise'])=(manifest-array['digest','lotCount','valuePaise']) and (newmanifest->>'lotCount')::integer=(manifest->>'lotCount')::integer+1 and (newmanifest->>'valuePaise')::bigint=(manifest->>'valuePaise')::bigint-waste and newmanifest->>'digest' ~ '^[a-f0-9]{64}$') is not true then raise exception 'Production or valuation mismatch';end if;
 if (jsonb_typeof(journal->'lines')='array' and jsonb_array_length(journal->'lines')=case when waste>0 then 3 else 2 end
  and (select count(*) from jsonb_array_elements(journal->'lines') j where j->>'accountCode'='1210' and (j->>'debitPaise')::bigint=net and (j->>'creditPaise')::bigint=0)=1
  and (select count(*) from jsonb_array_elements(journal->'lines') j where j->>'accountCode'='1200' and (j->>'debitPaise')::bigint=0 and (j->>'creditPaise')::bigint=rawcost)=1
  and (select count(*) from jsonb_array_elements(journal->'lines') j where j->>'accountCode'='5100' and (j->>'debitPaise')::bigint=waste and (j->>'creditPaise')::bigint=0)=case when waste>0 then 1 else 0 end) is not true then raise exception 'Production journal mismatch';end if;
 for movement in select value from jsonb_array_elements(cmd->'movements') loop
  lid:=movement->>'id';if lid is null or lid !~ '^[A-Za-z0-9_-]{1,128}$' or lid=any(moves_seen) then raise exception 'Invalid movement identity';end if;moves_seen:=array_append(moves_seen,lid);
  if (movement->>'branchId'=outlet and movement->>'actorUid'=uid::text and movement->>'referenceId'=bid and (movement->>'createdAt')::timestamptz=prepared and (
   (movement->>'movementType'='PRODUCTION_CONSUME' and movement->>'batchId'=any(seen) and lid like 'prod-'||prodid||'-%') or
   (movement->>'movementType'='PRODUCTION_OUTPUT' and lid='prod-output-'||prodid and movement->>'ingredientId'=iid and movement->>'batchId'=outid and (movement->>'qtyDeltaBase')::numeric=actual and (movement->>'totalCostPaise')::bigint=net))) is not true then raise exception 'Unverified movement';end if;
  if movement->>'movementType'='PRODUCTION_OUTPUT' then mv_count:=mv_count+1;end if;
 end loop;
 if mv_count<>1 then raise exception 'Missing production output movement';end if;
 -- All checks passed. Only the scoped new master, exact recipes, two raw ingredients,
 -- one produced lot, provenance, balanced journal, manifest and existing product are written.
 insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values
 (org,outlet,'ingredients',iid,ingredient),(org,outlet,'bomRecipes',sr,brew),(org,outlet,'bomRecipes',dr,drink),
 (org,outlet,'productionBatches',prodid,production),(org,outlet,prefix||'lots',outid,output),(org,outlet,prefix||'journals','je_prod_'||prodid,journal);
 for change in select value from jsonb_array_elements(cmd->'rawChanges') loop
  update pos.checkout_candidate_documents set body=change->'after',updated_at=now_at where organization_id=org and outlet_id=outlet and collection_path=prefix||'lots' and document_id=change->'before'->>'id';
 end loop;
 for movement in select value from jsonb_array_elements(cmd->'movements') loop
  insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values(org,outlet,prefix||'movements',movement->>'id',movement);
 end loop;
 update pos.checkout_candidate_documents set body=newmanifest,updated_at=now_at where organization_id=org and outlet_id=outlet and collection_path='posInventory' and document_id=outlet;
 update pos.checkout_candidate_documents set body=newproduct,updated_at=now_at where organization_id=org and outlet_id=outlet and collection_path='products' and document_id=pid;
 result:=jsonb_build_object('status','saved','requestId',rid,'productionId',prodid,'available',true,'outputMl',actual);
 insert into pos_google.filter_coffee_release_audit_v1(request_id,actor,session_id,payload_hash,evidence,result) values(rid,uid,sid,encode(sha256(convert_to(payload,'UTF8')),'hex'),cmd,result);
 return result;
end $$;
revoke all on function pos_google.confirm_filter_coffee_release_v2(uuid,uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.confirm_filter_coffee_release_v2(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
-- The previous POS frontend may still be open. Enforce the one prepared
-- order deduction in the database too; no other ingredients are affected.
create function pos_google.guard_pending_coffee_order_v2() returns trigger language plpgsql set search_path='' as $$
declare source jsonb; reserved numeric; bulk numeric; oldqty numeric; newqty numeric; cost_delta bigint; quantity_cups integer; cost_valid boolean;
begin
 select body into source from pos.checkout_candidate_documents where organization_id=old.organization_id and outlet_id=old.outlet_id and collection_path='productionBatches' and document_id=old.body->>'productionBatchId';
 if source->>'pendingPreparedCoffeeCups' is null then return new;end if;
 reserved:=(source->>'pendingPreparedCoffeeCups')::numeric*20;
 bulk:=(source->>'measuredBulkMl')::numeric;
 oldqty:=(old.body->>'remainingQty')::numeric;
 newqty:=(new.body->>'remainingQty')::numeric;
 if oldqty<=bulk then return new;end if;
 if oldqty<>(old.body->>'initialQty')::numeric or oldqty<>bulk+reserved then raise exception 'Partially reconciled prepared Filter Coffee order';end if;
 if new.body=old.body then return new;end if;
 -- Expiry disposal remains available only after the recorded expiry.
 if newqty=0 and new.body->>'status'='EXPIRED' and (old.body->>'expiresAt')::timestamptz<=clock_timestamp() then return new;end if;
 cost_delta:=(old.body->>'remainingInvoiceValuePaise')::bigint-(new.body->>'remainingInvoiceValuePaise')::bigint;
 quantity_cups:=(reserved/20)::integer;
 if bulk=0 then
  cost_valid:=cost_delta=(old.body->>'remainingInvoiceValuePaise')::bigint;
 elsif quantity_cups between 1 and 50 then
  -- Different valid cart-line quantities can round their FIFO allocations
  -- separately. Accept exactly the cost totals attainable by those splits.
  with recursive costs(cups,cost) as (
   select 0,0::bigint
   union
   select c.cups+n,c.cost+round(n*20*(old.body->>'unitCostPaise')::numeric)::bigint
   from costs c cross join lateral generate_series(1,quantity_cups-c.cups) n
  ) select exists(select 1 from costs where cups=quantity_cups and cost=cost_delta) into cost_valid;
 else cost_valid:=false;
 end if;
 if (newqty=bulk and cost_valid and (new.body->>'remainingInvoiceValuePaise')::bigint>=0 and new.body-array['remainingQty','remainingInvoiceValuePaise']=old.body-array['remainingQty','remainingInvoiceValuePaise']) is not true then
  raise exception 'Bill the complete prepared Filter Coffee order before any new coffee';
 end if;
 return new;
end $$;
revoke all on function pos_google.guard_pending_coffee_order_v2() from public,anon,authenticated,service_role,paanagam_pos_runtime;
create trigger coffee_prepared_order_guard before update of body on pos.checkout_candidate_documents for each row
 when (old.organization_id='paanagam' and old.outlet_id='branch_valayapatty' and old.collection_path='posInventory/branch_valayapatty/lots' and old.body->>'ingredientId'='ing_coffee_decoction' and old.body->>'sourceType'='PRODUCTION')
 execute function pos_google.guard_pending_coffee_order_v2();
commit;
