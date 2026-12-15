-- Separate immutable claim and outcome. A missing outcome requires provider reconciliation.
create policy cashier_receipt_dispatch on pos.checkout_candidate_documents for insert to paanagam_pos_runtime
with check (organization_id='paanagam' and outlet_id='branch_valayapatty' and body->>'id'=document_id
 and ((collection_path='posInventory/branch_valayapatty/receiptClaims' and body->>'state'='CLAIMED')
 or (collection_path='posInventory/branch_valayapatty/receiptResults'
 and body->>'state' in ('ACCEPTED','REVIEW','SUPPRESSED','REJECTED'))));
