-- POS-only candidate. Test in disposable PostgreSQL; no live installation by source changes.
begin;
create table pos_google.expired_waste_audit_v1(
 lot_id text primary key, actor uuid not null, session_id uuid not null, recorded_at timestamptz not null default clock_timestamp(),
 quantity numeric not null check(quantity>0), loss_paise bigint not null check(loss_paise>=0), before_state jsonb not null,after_state jsonb not null
);
alter table pos_google.expired_waste_audit_v1 enable row level security;
alter table pos_google.expired_waste_audit_v1 force row level security;
revoke all on pos_google.expired_waste_audit_v1 from public,anon,authenticated,service_role,paanagam_pos_runtime;
create function pos_google.expired_waste_immutable_v1() returns trigger language plpgsql set search_path='' as $$
begin raise exception 'Expired waste audit is immutable';end $$;
revoke all on function pos_google.expired_waste_immutable_v1() from public,anon,authenticated,service_role,paanagam_pos_runtime;
create trigger expired_waste_immutable before update or delete or truncate on pos_google.expired_waste_audit_v1
 for each statement execute function pos_google.expired_waste_immutable_v1();

create function pos_google.confirm_expired_waste_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 org constant text:='paanagam'; outlet constant text:='branch_valayapatty'; prefix constant text:='posInventory/branch_valayapatty/';
 stamp bigint:=floor(extract(epoch from clock_timestamp())); now_at timestamptz:=clock_timestamp();
 ev jsonb; cmd jsonb; lot jsonb; ingredient jsonb; manifest jsonb; newlot jsonb; newmanifest jsonb; movement jsonb; journal jsonb;
 lid text; iid text; ref text; qty numeric; loss bigint; day date:=(now_at at time zone 'Asia/Kolkata')::date;
begin
 if payload is null or octet_length(payload)>150000 or pos_google.google_owner_proof_private_v1(
  'google-expired-waste-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true
 then raise exception 'Invalid waste proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable'; end if;
 perform 1 from pos_google.google_owner_bindings_v1 b where b.user_id=uid and b.session_id=sid and b.google_subject=ev->>'googleSubject' and b.verified_at<=stamp and b.expires_at>stamp for share;
 if not found then raise exception 'Owner binding unavailable'; end if;
 perform 1 from pos.auth_memberships where user_id=uid and organization_id=org and outlet_id=outlet and role='OWNER' and status='active' for share;
 if not found then raise exception 'Inactive owner'; end if;
 perform 1 from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='branches' and document_id=outlet and body->>'active'='true' for share;
 if not found then raise exception 'Inactive outlet'; end if;
 cmd:=payload::jsonb;lid:=cmd->>'lotId';
 if (jsonb_typeof(cmd)='object' and cmd-array['lotId','item','beforeLot','beforeManifest','afterLot','afterManifest']='{}'::jsonb and lid ~ '^[A-Za-z0-9_-]{1,128}$') is not true
 then raise exception 'Invalid waste selection';end if;
 select body into strict manifest from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='posInventory' and document_id=outlet for update;
 if exists(select 1 from pos_google.expired_waste_audit_v1 where lot_id=lid) then raise exception 'Waste already recorded';end if;
 if manifest is distinct from cmd->'beforeManifest' or manifest->>'state' is distinct from 'RECONCILED_READ_ONLY' or manifest->>'legacyWritesFrozen' is distinct from 'true'
 then raise exception 'Inventory changed';end if;
 select body into strict lot from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path=prefix||'lots' and document_id=lid for update;
 iid:=lot->>'ingredientId';qty:=(lot->>'remainingQty')::numeric;loss:=(lot->>'remainingInvoiceValuePaise')::bigint;
 if (lot=cmd->'beforeLot' and lot->>'id'=lid and lot->>'branchId'=outlet and lot->>'sourceType' in ('PURCHASE','OPENING') and qty>0 and loss>=0
     and (lot->>'status'='EXPIRED' or (lot->>'expiryDate')::date<day or (lot->>'expiresAt' is not null and (lot->>'expiresAt')::timestamptz<=now_at))) is not true
 then raise exception 'Expired lot changed or unavailable';end if;
 select body into strict ingredient from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='ingredients' and document_id=iid for share;
 if (ingredient->>'perishable'='true' and coalesce(ingredient->>'defaultClassification','RAW_MATERIAL')<>'SEMI_FINISHED' and ingredient->>'id'=iid
     and cmd->'item'->>'lotId'=lid and cmd->'item'->>'ingredientId'=iid and (cmd->'item'->>'quantity')::numeric=qty and (cmd->'item'->>'lossPaise')::bigint=loss) is not true
 then raise exception 'Invalid raw-material waste';end if;
 newlot:=lot||jsonb_build_object('remainingQty',0,'remainingInvoiceValuePaise',0,'status','EXPIRED');newmanifest:=cmd->'afterManifest';
 if newlot is distinct from cmd->'afterLot' or (newmanifest-array['valuePaise','digest']) is distinct from (manifest-array['valuePaise','digest'])
     or ((newmanifest->>'valuePaise')::bigint=(manifest->>'valuePaise')::bigint-loss and (newmanifest->>'valuePaise')::bigint>=0 and newmanifest->>'digest' ~ '^[a-f0-9]{64}$') is not true
 then raise exception 'Invalid waste reconciliation';end if;
 ref:='waste_expired_'||encode(sha256(convert_to(lid,'UTF8')),'hex');
 movement:=jsonb_build_object('id',ref,'idempotencyKey',ref,'branchId',outlet,'ingredientId',iid,'batchId',lid,'movementType','WASTAGE','qtyDeltaBase',-qty,
   'unitCostPaise',(lot->>'unitCostPaise')::numeric,'totalCostPaise',loss,'referenceId',ref,'notes','Owner confirmed expired lot disposal','actorUid',uid,'createdAt',now_at);
 if loss>0 then
  journal:=jsonb_build_object('id','je_'||ref,'branchId',outlet,'date',now_at,'referenceId',ref,'narration','Expired stock wastage: '||coalesce(ingredient->>'name',iid),
   'lines',jsonb_build_array(jsonb_build_object('accountCode','5100','accountName','Inventory Wastage & Variance Loss','debitPaise',loss,'creditPaise',0),
                           jsonb_build_object('accountCode','1200','accountName','Inventory (FIFO Stock)','debitPaise',0,'creditPaise',loss)),
   'totalDebitPaise',loss,'totalCreditPaise',loss,'postedBy',uid,'createdAt',now_at);
 end if;
 insert into pos_google.expired_waste_audit_v1(lot_id,actor,session_id,quantity,loss_paise,before_state,after_state)
 values(lid,uid,sid,qty,loss,jsonb_build_object('lot',lot,'manifest',manifest),jsonb_build_object('lot',newlot,'manifest',newmanifest,'movement',movement,'journal',journal));
 update pos.checkout_candidate_documents set body=newlot,updated_at=now_at where organization_id=org and outlet_id=outlet and collection_path=prefix||'lots' and document_id=lid;
 update pos.checkout_candidate_documents set body=newmanifest,updated_at=now_at where organization_id=org and outlet_id=outlet and collection_path='posInventory' and document_id=outlet;
 insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values(org,outlet,prefix||'movements',ref,movement);
 if journal is not null then
  insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values(org,outlet,prefix||'journals','je_'||ref,journal);
 end if;
 return jsonb_build_object('status','saved','lotId',lid,'quantity',qty,'lossPaise',loss,'referenceId',ref);
end $$;
revoke all on function pos_google.confirm_expired_waste_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.confirm_expired_waste_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
