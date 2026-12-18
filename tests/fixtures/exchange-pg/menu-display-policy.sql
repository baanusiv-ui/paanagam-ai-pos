-- Only the POS server may write. It verifies current OWNER membership and AAL2.
-- Do not grant this policy to Supabase clients or the analytics runtime.
do $menu$
declare
 scope constant text := $s$organization_id='paanagam' and outlet_id='branch_valayapatty'
  and collection_path='posInventory/branch_valayapatty/settings' and document_id='display_menu'$s$;
 valid constant text := $v$jsonb_typeof(body->'version')='number' and body->>'version' ~ '^[1-9][0-9]{0,15}$'
  and body->'rows' in ('2','3','4','5','6')
  and body->'columns' in ('3','4','5','6','7','8')
  and jsonb_typeof(body->'categories')='object'
  and jsonb_typeof(body->'hiddenProductIds')='array'
  and jsonb_typeof(body->'orderedProductIds')='array'
  and jsonb_typeof(body->'updatedBy')='string' and jsonb_typeof(body->'updatedAt')='string'
  and body - array['version','rows','columns','categories','hiddenProductIds','orderedProductIds','updatedBy','updatedAt']::text[]='{}'::jsonb$v$;
begin
 execute format('create policy cashier_menu_display_insert on pos.checkout_candidate_documents for insert to paanagam_pos_runtime with check ((%s) and (%s))',scope,valid);
 execute format('create policy cashier_menu_display_update on pos.checkout_candidate_documents for update to paanagam_pos_runtime using (%s) with check ((%s) and (%s))',scope,scope,valid);
end $menu$;

-- Audit IDs have no matching runtime update or delete policy.
create policy cashier_menu_display_audit on pos.checkout_candidate_documents
for insert to paanagam_pos_runtime
with check (organization_id='paanagam' and outlet_id='branch_valayapatty'
 and collection_path='posInventory/branch_valayapatty/settings'
 and document_id ~ '^display_menu_audit_[1-9][0-9]{0,15}$'
 and document_id='display_menu_audit_'||(body#>>'{next,version}')
 and body->>'action'='BILLING_MENU_UPDATED' and body->>'role'='OWNER'
 and body->>'actor'=body#>>'{next,updatedBy}' and body->>'at'=body#>>'{next,updatedAt}'
 and jsonb_typeof(body#>'{previous,version}')='number'
 and jsonb_typeof(body#>'{next,version}')='number'
 and body - array['action','role','actor','at','previous','next']::text[]='{}'::jsonb);
