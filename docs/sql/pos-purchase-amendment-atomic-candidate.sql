-- Candidate only: install in disposable PostgreSQL first. No production migration.
-- A DBA verifies original payment/credit and FIFO consumption evidence separately; never accept it from a browser.
-- Supports both untouched and partially/fully consumed single-line untaxed direct purchases.
begin;
create table pos_google.purchase_amendment_approval_v1 (
 receipt_id text primary key,
 original_paise bigint not null check(original_paise>0),
 corrected_paise bigint not null check(corrected_paise>0 and corrected_paise<original_paise),
 payment text not null check(payment in ('CASH','UPI','BANK','CREDIT')),
 baseline_digest text not null check(baseline_digest ~ '^[0-9a-f]{64}$'),
 evidence_reference text not null check(length(trim(evidence_reference)) between 1 and 500),
 verified_by text not null check(length(trim(verified_by)) between 1 and 128),
 remaining_qty numeric check(remaining_qty is null or remaining_qty>=0),
 consumed_qty numeric check(consumed_qty is null or consumed_qty>=0),
 consumed_posted_cost_paise bigint check(consumed_posted_cost_paise is null or consumed_posted_cost_paise>=0),
 consumption_reference text check(consumption_reference is null or length(trim(consumption_reference)) between 1 and 500)
);
create table pos_google.purchase_amendment_audit_v1 (
 receipt_id text primary key, actor uuid not null, session_id uuid not null,
 recorded_at timestamptz not null default clock_timestamp(), evidence jsonb not null,
 before_state jsonb not null, after_state jsonb not null
);
alter table pos_google.purchase_amendment_approval_v1 enable row level security;
alter table pos_google.purchase_amendment_approval_v1 force row level security;
alter table pos_google.purchase_amendment_audit_v1 enable row level security;
alter table pos_google.purchase_amendment_audit_v1 force row level security;
revoke all on pos_google.purchase_amendment_approval_v1,pos_google.purchase_amendment_audit_v1 from public,anon,authenticated,service_role,paanagam_pos_runtime;

create function pos_google.confirm_purchase_amendment_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns text language plpgsql security definer set search_path='' as $fn$
declare
 org constant text:='paanagam'; outlet constant text:='branch_valayapatty';
 prefix constant text:='posInventory/branch_valayapatty/';
 stamp bigint:=floor(extract(epoch from clock_timestamp()));
 ev jsonb; cmd jsonb; receipt jsonb; lot jsonb; manifest jsonb; oldjournal jsonb;
 newreceipt jsonb; newlot jsonb; newmanifest jsonb; adjustment jsonb;
 approval pos_google.purchase_amendment_approval_v1%rowtype;
 rid text; lid text; jid text; account text;
 original bigint; corrected bigint; delta bigint;
 qty numeric; rem_qty numeric; consumed_qty numeric;
 old_rem_val bigint; new_rem_val bigint; old_consumed_cost bigint;
 inv_delta bigint; cogs_delta bigint; expected_lines int;
begin
 if pos_google.google_owner_proof_private_v1('purchase-amendment-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true
 then raise exception 'Invalid amendment proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable'; end if;
 perform 1 from pos_google.google_owner_bindings_v1 b where b.user_id=uid and b.session_id=sid and b.google_subject=ev->>'googleSubject' and b.verified_at<=stamp and b.expires_at>stamp for share;
 if not found then raise exception 'Owner binding unavailable'; end if;
 perform 1 from pos.auth_memberships m where m.user_id=uid and m.organization_id=org and m.outlet_id=outlet and m.role='OWNER' and m.status='active' for share;
 if not found then raise exception 'Inactive owner'; end if;
 perform 1 from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='branches' and document_id=outlet and body->>'active'='true' for share;
 if not found then raise exception 'Inactive outlet'; end if;
 cmd:=payload::jsonb; rid:=cmd->>'receiptId'; lid:=cmd->>'lotId';
 original:=(cmd->>'originalPaise')::bigint; corrected:=(cmd->>'correctedPaise')::bigint;
 if (rid ~ '^direct_[a-f0-9]{64}$' and lid ~ '^lot_[a-f0-9]{64}$' and original>corrected and corrected>0 and length(trim(cmd->>'reason')) between 3 and 500) is not true then raise exception 'Invalid amendment'; end if;
 delta:=original-corrected;
 -- Serialize all inventory and amendment mutations for this outlet.
 select body into strict manifest from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path='posInventory' and document_id=outlet for update;
 if exists(select 1 from pos_google.purchase_amendment_audit_v1 where receipt_id=rid) then raise exception 'Purchase amendment already recorded'; end if;
 if manifest is distinct from cmd->'beforeManifest' or manifest->>'state' is distinct from 'RECONCILED_READ_ONLY' or manifest->>'legacyWritesFrozen' is distinct from 'true' then raise exception 'Inventory changed'; end if;
 select body into strict receipt from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path=prefix||'purchaseReceipts' and document_id=rid for update;
 select body into strict lot from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path=prefix||'lots' and document_id=lid for update;
 if receipt is distinct from cmd->'beforeReceipt' or lot is distinct from cmd->'beforeLot' then raise exception 'Purchase changed'; end if;
 qty:=(lot->>'initialQty')::numeric;
 rem_qty:=(lot->>'remainingQty')::numeric;
 old_rem_val:=(lot->>'remainingInvoiceValuePaise')::bigint;
 if (receipt->>'id'=rid and receipt->>'branchId'=outlet and lot->>'id'=lid and lot->>'branchId'=outlet
 and receipt->>'supplierId'=lot->>'supplierId' and lot->>'sourceType'='PURCHASE' and lot->>'status'='ACTIVE'
 and qty>0 and rem_qty>=0 and rem_qty<=qty
 and (lot->>'originalInvoiceTotalPaise')::bigint=original
 and old_rem_val>=0 and old_rem_val<=original
 and (rem_qty>0 or old_rem_val=0)
 and (receipt->>'totalPaise')::bigint=original and (receipt->>'netPaise')::bigint=original and (receipt->>'taxPaise')::bigint=0
 and jsonb_array_length(receipt->'lines')=1 and jsonb_array_length(receipt->'batches')=1
 and receipt->'batches'->0->>'id'=lid and receipt->'lines'->0->>'ingredientId'=lot->>'ingredientId'
 and (receipt->'lines'->0->>'qty')::numeric=qty and (receipt->'lines'->0->>'netPaise')::bigint=original) is not true
 then raise exception 'Only single-line untaxed direct purchases with reconciled FIFO valuation supported'; end if;
 consumed_qty:=round(qty-rem_qty,6);
 old_consumed_cost:=original-old_rem_val;
 new_rem_val:=round(corrected::numeric*(rem_qty/qty))::bigint;
 inv_delta:=old_rem_val-new_rem_val;
 cogs_delta:=delta-inv_delta;
 if inv_delta<0 or cogs_delta<0 then raise exception 'Existing valuation needs independent reconciliation'; end if;
 account:=case receipt->>'payment' when 'CASH' then '1010' when 'BANK' then '1030' when 'UPI' then '1030' when 'CREDIT' then '2200' else null end;
 jid:=receipt->'journal'->>'id';
 select body into strict oldjournal from pos.checkout_candidate_documents where organization_id=org and outlet_id=outlet and collection_path=prefix||'journals' and document_id=jid for share;
 if (account is not null and oldjournal=receipt->'journal' and oldjournal->>'referenceId'=rid and jsonb_array_length(oldjournal->'lines')=2
 and exists(select 1 from jsonb_array_elements(oldjournal->'lines') l where l->>'accountCode'='1200' and (l->>'debitPaise')::bigint=original and (l->>'creditPaise')::bigint=0)
 and exists(select 1 from jsonb_array_elements(oldjournal->'lines') l where l->>'accountCode'=account and (l->>'creditPaise')::bigint=original and (l->>'debitPaise')::bigint=0)) is not true then raise exception 'Original journal mismatch'; end if;
 select * into approval from pos_google.purchase_amendment_approval_v1 where receipt_id=rid for update;
 if not found or approval.original_paise<>original or approval.corrected_paise<>corrected or approval.payment is distinct from receipt->>'payment' or approval.baseline_digest is distinct from manifest->>'digest' or approval.verified_by=uid::text then raise exception 'Independent payment evidence missing or stale'; end if;
 if consumed_qty>0 and (approval.remaining_qty is distinct from rem_qty or approval.consumed_qty is distinct from consumed_qty or approval.consumed_posted_cost_paise is distinct from old_consumed_cost or approval.consumption_reference is null) then raise exception 'Independent FIFO consumption evidence missing or stale'; end if;
 newlot:=cmd->'afterLot'; newreceipt:=cmd->'afterReceipt'; newmanifest:=cmd->'afterManifest'; adjustment:=cmd->'journal';
 -- The signed server computes the canonical inventory digest. SQL independently checks the only permitted changes.
 if (newlot - array['unitCostPaise','unitCostMicroPaise','originalInvoiceTotalPaise','remainingInvoiceValuePaise']) is distinct from
    (lot - array['unitCostPaise','unitCostMicroPaise','originalInvoiceTotalPaise','remainingInvoiceValuePaise'])
 or ((newlot->>'originalInvoiceTotalPaise')::bigint=corrected and (newlot->>'remainingInvoiceValuePaise')::bigint=new_rem_val
 and abs((newlot->>'unitCostPaise')::numeric-corrected/qty)<0.000000001
 and (newlot->>'unitCostMicroPaise')::bigint=round(corrected/qty*10000)) is not true then raise exception 'Invalid corrected lot'; end if;
 if (newmanifest - array['digest','valuePaise']) is distinct from (manifest - array['digest','valuePaise'])
 or ((newmanifest->>'valuePaise')::bigint=(manifest->>'valuePaise')::bigint-inv_delta and newmanifest->>'digest' ~ '^[0-9a-f]{64}$') is not true then raise exception 'Invalid corrected baseline'; end if;
 if (newreceipt - array['totalPaise','netPaise','lines','batches','journal']) is distinct from (receipt - array['totalPaise','netPaise','lines','batches','journal'])
 or ((newreceipt->>'totalPaise')::bigint=corrected and (newreceipt->>'netPaise')::bigint=corrected
 and newreceipt->'batches'=jsonb_build_array(newlot)
 and jsonb_array_length(newreceipt->'lines')=1 and ((newreceipt->'lines'->0) - array['rate','netPaise'])=((receipt->'lines'->0) - array['rate','netPaise'])
 and (newreceipt->'lines'->0->>'netPaise')::bigint=corrected and abs((newreceipt->'lines'->0->>'rate')::numeric-(corrected/100.0)/(receipt->'lines'->0->>'quantity')::numeric)<0.000000001
 and ((newreceipt->'journal') - array['lines','totalDebitPaise','totalCreditPaise'])=(oldjournal - array['lines','totalDebitPaise','totalCreditPaise'])
 and (newreceipt->'journal'->>'totalDebitPaise')::bigint=corrected and (newreceipt->'journal'->>'totalCreditPaise')::bigint=corrected
 and jsonb_array_length(newreceipt->'journal'->'lines')=2
 and exists(select 1 from jsonb_array_elements(newreceipt->'journal'->'lines') l where l->>'accountCode'='1200' and (l->>'debitPaise')::bigint=corrected and (l->>'creditPaise')::bigint=0)
 and exists(select 1 from jsonb_array_elements(newreceipt->'journal'->'lines') l where l->>'accountCode'=account and (l->>'creditPaise')::bigint=corrected and (l->>'debitPaise')::bigint=0)) is not true then raise exception 'Invalid effective receipt'; end if;
 expected_lines:=1 + case when inv_delta>0 then 1 else 0 end + case when cogs_delta>0 then 1 else 0 end;
 if (adjustment->>'id'='je_amend_'||rid and adjustment->>'branchId'=outlet and adjustment->>'postedBy'=uid::text and adjustment->>'referenceId'=rid
 and (adjustment->>'totalDebitPaise')::bigint=delta and (adjustment->>'totalCreditPaise')::bigint=delta
 and jsonb_array_length(adjustment->'lines')=expected_lines
 and exists(select 1 from jsonb_array_elements(adjustment->'lines') l where l->>'accountCode'=account and (l->>'debitPaise')::bigint=delta and (l->>'creditPaise')::bigint=0)
 and (inv_delta=0 or exists(select 1 from jsonb_array_elements(adjustment->'lines') l where l->>'accountCode'='1200' and (l->>'creditPaise')::bigint=inv_delta and (l->>'debitPaise')::bigint=0))
 and (cogs_delta=0 or exists(select 1 from jsonb_array_elements(adjustment->'lines') l where l->>'accountCode'='5000' and (l->>'creditPaise')::bigint=cogs_delta and (l->>'debitPaise')::bigint=0))
 ) is not true then raise exception 'Unbalanced amendment'; end if;
 insert into pos_google.purchase_amendment_audit_v1(receipt_id,actor,session_id,evidence,before_state,after_state)
 values(rid,uid,sid,to_jsonb(approval),
  jsonb_build_object('receipt',receipt,'lot',lot,'manifest',manifest,'consumedQty',consumed_qty,'oldConsumedCostPaise',old_consumed_cost),
  jsonb_build_object('receipt',newreceipt,'lot',newlot,'manifest',newmanifest,'journal',adjustment,'inventoryReductionPaise',inv_delta,'consumedCostReductionPaise',cogs_delta,'reason',cmd->>'reason'));
 update pos.checkout_candidate_documents set body=newlot,updated_at=clock_timestamp() where organization_id=org and outlet_id=outlet and collection_path=prefix||'lots' and document_id=lid;
 update pos.checkout_candidate_documents set body=newreceipt,updated_at=clock_timestamp() where organization_id=org and outlet_id=outlet and collection_path=prefix||'purchaseReceipts' and document_id=rid;
 update pos.checkout_candidate_documents set body=newmanifest,updated_at=clock_timestamp() where organization_id=org and outlet_id=outlet and collection_path='posInventory' and document_id=outlet;
 insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body) values(org,outlet,prefix||'journals',adjustment->>'id',adjustment);
 return rid;
end $fn$;
revoke all on function pos_google.confirm_purchase_amendment_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.confirm_purchase_amendment_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
