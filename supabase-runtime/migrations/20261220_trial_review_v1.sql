-- Separate owner-approved, append-only trial review policy. No financial posting.
begin;
set local lock_timeout='3s';
set local statement_timeout='30s';
-- Authenticated membership and AAL2 are verified server-side. No client grants.
create policy trial_review_insert_v1 on pos.checkout_candidate_documents
for insert to paanagam_pos_runtime
with check (
 organization_id='paanagam' and outlet_id='branch_valayapatty'
 and collection_path='posInventory/branch_valayapatty/settings'
 and body->>'assurance'='aal2'
 and body->>'version' ~ '^[a-f0-9]{64}$' and body->>'ledger' ~ '^[a-f0-9]{64}$'
 and jsonb_typeof(body->'at')='string' and jsonb_typeof(body->'shiftId')='string'
 and jsonb_typeof(body->'cashier')='string'
 and jsonb_array_length(body->'links')=2
 and body#>>'{links,0,method}'='CASH' and body#>>'{links,0,amountPaise}'='6000'
 and body#>>'{links,1,method}'='UPI' and body#>>'{links,1,amountPaise}'='2000'
 and (
  (document_id='trial_20261218_review_v1'
   and body->>'finding'='NO_FUNDS_OR_STOCK_MOVED_SIMULATED_FLOAT_AND_COUNT'
   and jsonb_typeof(body->'reviewer')='string' and body->>'reviewer'<>body->>'cashier'
   and jsonb_array_length(body->'refs')=3
   and body-array['version','ledger','shiftId','cashier','links','reviewer','refs','assurance','finding','at']::text[]='{}'::jsonb)
  or (document_id='trial_20261218_approval_v1'
   and body->>'kind'='TRIAL_REPORT_ADJUSTMENT'
   and jsonb_typeof(body->'owner')='string' and body->>'reviewHash' ~ '^[a-f0-9]{64}$'
   and body->'revenueAdjustmentPaise'='-8000'::jsonb and body->'drawerPostingPaise'='0'::jsonb
   and body->'drawerExceptionPaise'='34000'::jsonb
   and body-array['version','ledger','shiftId','cashier','links','reviewHash','owner','assurance','kind','revenueAdjustmentPaise','drawerExceptionPaise','drawerPostingPaise','at']::text[]='{}'::jsonb)
 )
);
commit;
