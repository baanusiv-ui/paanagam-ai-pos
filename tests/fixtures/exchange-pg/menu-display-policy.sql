-- Proposed narrow policy for the POS menu-display settings document only.
-- Register through the canonical PBOS migration ledger before hosted activation.
-- The existing runtime is OWNER/AAL2-only; this policy does not expose public or staff access.
create policy cashier_menu_display_insert on pos.checkout_candidate_documents
for insert to paanagam_pos_runtime
with check (organization_id='paanagam' and outlet_id='branch_valayapatty'
 and collection_path='posInventory/branch_valayapatty/settings' and document_id='display_menu'
 and jsonb_typeof(body->'hiddenProductIds')='array' and jsonb_typeof(body->'version')='number'
 and jsonb_typeof(body->'orderedProductIds')='array');
create policy cashier_menu_display_update on pos.checkout_candidate_documents
for update to paanagam_pos_runtime
using (organization_id='paanagam' and outlet_id='branch_valayapatty'
 and collection_path='posInventory/branch_valayapatty/settings' and document_id='display_menu')
with check (organization_id='paanagam' and outlet_id='branch_valayapatty'
 and collection_path='posInventory/branch_valayapatty/settings' and document_id='display_menu'
 and jsonb_typeof(body->'hiddenProductIds')='array' and jsonb_typeof(body->'version')='number'
 and jsonb_typeof(body->'orderedProductIds')='array');
