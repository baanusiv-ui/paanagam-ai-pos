-- Proposal only. The existing scoped cashier_read policy covers this path.
-- No UPDATE or DELETE policy. Runtime privileges on other paths are unchanged.
create policy cashier_stock_review_insert_v1 on pos.checkout_candidate_documents
for insert to paanagam_pos_runtime with check (
 organization_id='paanagam' and outlet_id='branch_valayapatty'
 and collection_path='posInventory/branch_valayapatty/stockReviews'
 and body->>'branchId'=outlet_id and body->>'id'=document_id
 and body->>'key' ~ '^[a-zA-Z0-9_-]{8,64}$'
 and length(body->>'by') between 1 and 128
 and length(body->>'at') between 20 and 32
 and (
  (body->>'kind'='COUNT' and document_id='count_'||(body->>'key')
   and body->>'revision' ~ '^[0-9a-f]{64}$'
   and jsonb_typeof(body->'rows')='array' and jsonb_array_length(body->'rows') between 1 and 500)
  or (body->>'kind'='DECISION' and document_id='decision_'||(body->>'key')
   and body->>'status' in ('APPROVED','REJECTED') and length(btrim(body->>'note')) between 1 and 250)
 )
);
