-- Receive approved orders without granting the runtime write access to the order master.
create policy cashier_receive on pos.checkout_candidate_documents for insert to paanagam_pos_runtime
with check (organization_id='paanagam' and outlet_id='branch_valayapatty'
 and collection_path='posInventory/branch_valayapatty/purchaseReceipts'
 and body->>'id'=document_id and body->>'branchId'=outlet_id
 and jsonb_typeof(body->'invoiceKey')='string' and length(body->>'invoiceKey') between 1 and 500);
create unique index cashier_invoice_once on pos.checkout_candidate_documents
 (organization_id,outlet_id,(body->>'invoiceKey'))
 where collection_path='posInventory/branch_valayapatty/purchaseReceipts';
