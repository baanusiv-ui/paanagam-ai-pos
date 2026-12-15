-- Isolated checkout compatibility store only. No production or Auth privileges.
grant select on pos.checkout_candidate_documents to paanagam_pos_runtime;
grant insert(organization_id,outlet_id,collection_path,document_id,body),update(body,updated_at)
 on pos.checkout_candidate_documents to paanagam_pos_runtime;
create policy cashier_read on pos.checkout_candidate_documents for select to paanagam_pos_runtime
using(organization_id='paanagam' and outlet_id='branch_valayapatty' and
 (collection_path in ('users','branches','products','ingredients','bomRecipes','posInventory','posProcurement','productionBatches','shifts')
 or collection_path like 'posInventory/branch_valayapatty/%'));
create policy cashier_create on pos.checkout_candidate_documents for insert to paanagam_pos_runtime
with check(organization_id='paanagam' and outlet_id='branch_valayapatty' and
 (collection_path in ('productionBatches','shifts') or collection_path ~ '^posInventory/branch_valayapatty/(sales|lots|journals|movements|finishedGoods|checkoutCommands|blindShiftCounts|heldBills|receiptOutbox|refundCommands|refundRecords|productionCommands|packingCommands|packingRecords)$'
 or (collection_path='posInventory' and document_id='branch_valayapatty')));
create policy cashier_update on pos.checkout_candidate_documents for update to paanagam_pos_runtime
using(organization_id='paanagam' and outlet_id='branch_valayapatty' and
 (collection_path='shifts' or collection_path ~ '^posInventory/branch_valayapatty/(sales|lots|finishedGoods|heldBills)$'
 or (collection_path='posInventory' and document_id='branch_valayapatty')));
create unique index one_open_candidate_shift on pos.checkout_candidate_documents(organization_id,outlet_id)
 where collection_path='shifts' and body->>'status' in ('OPEN','REOPENED');
