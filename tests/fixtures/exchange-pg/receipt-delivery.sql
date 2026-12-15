create policy cashier_receipt_delivery on pos.checkout_candidate_documents for insert to paanagam_pos_runtime
with check (organization_id='paanagam' and outlet_id='branch_valayapatty'
 and collection_path='posInventory/branch_valayapatty/receiptDelivery'
 and document_id=body->>'id' and body->>'state' in ('sent','delivered','read','failed')
 and jsonb_typeof(body->'saleId')='string' and jsonb_typeof(body->'timestamp')='number'
 and body - array['id','state','saleId','timestamp']::text[] = '{}'::jsonb);
