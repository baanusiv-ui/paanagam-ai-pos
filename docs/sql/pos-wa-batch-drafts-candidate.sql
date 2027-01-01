-- Dry-run/review candidate; never grant direct campaign or PBOS table access to runtime.
-- Run only after isolated PostgreSQL acceptance and owner authorization. No table writes.
BEGIN;
CREATE OR REPLACE FUNCTION pos.wa_batch_drafts_v1(actor uuid, deadline bigint, phone_number_id text, waba_id text, staff_hash text, proof bytea)
RETURNS jsonb LANGUAGE plpgsql STRICT SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE expected bytea; stamp bigint:=floor(extract(epoch from clock_timestamp()));
BEGIN
 IF phone_number_id !~ '^[0-9]{8,30}$' OR waba_id !~ '^[0-9]{8,30}$' OR staff_hash !~ '^[a-f0-9]{64}$' THEN RAISE EXCEPTION 'Denied'; END IF;
 SELECT extensions.hmac(convert_to('wa-batch-v1:pos:paanagam:branch_valayapatty:'||actor||':'||deadline||':'||phone_number_id||':'||waba_id||':'||staff_hash,'UTF8'),material,'sha256') INTO expected FROM pos.owner_broker_key WHERE singleton;
 IF deadline<=stamp OR deadline>stamp+30 OR expected IS NULL OR sha256(expected)<>sha256(proof) OR NOT EXISTS(SELECT 1 FROM pos.auth_memberships WHERE user_id=actor AND organization_id='paanagam' AND outlet_id='branch_valayapatty' AND role='OWNER' AND status='active') THEN RAISE EXCEPTION 'Denied'; END IF;
 RETURN (WITH incoming AS (
   SELECT received_at,body->>'providerMessageId' mid,body#>'{payload,entry,0,changes,0,value}' v FROM pbos.whatsapp_inbox
   WHERE organization_id='paanagam' AND outlet_id='branch_valayapatty' AND received_at>=now()-interval '30 days' AND body->>'ownership'='pbos_customer_v1' AND body->>'kind'='message' AND body#>>'{binding,phoneNumberId}'=phone_number_id AND body#>>'{binding,wabaId}'=waba_id
 ), messages AS (
   SELECT received_at,mid,btrim(m#>>'{text,body}') message
   FROM incoming CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(v->'messages')='array' THEN v->'messages' ELSE '[]'::jsonb END) m
   WHERE m->>'from'~'^[1-9][0-9]{6,14}$' AND encode(sha256(convert_to('+'||(m->>'from'),'UTF8')),'hex')=staff_hash AND m->>'type'='text' AND m->>'id'=mid AND length(mid) BETWEEN 1 AND 250 AND v#>>'{metadata,phone_number_id}'=phone_number_id
     AND m#>>'{text,body}' IS NOT NULL
 ), grouped AS (
   SELECT date_trunc('milliseconds',min(received_at)) received_at,'wa-batch-'||left(encode(sha256(convert_to('wa-batch:'||mid,'UTF8')),'hex'),32) key,
     CASE WHEN count(DISTINCT message)=1 AND length(min(message))<=350 AND min(message)!~'[[:cntrl:]]' THEN min(message) ELSE null END message
   FROM messages GROUP BY mid HAVING bool_or(message~*'^(batch|production|உற்பத்தி)[ ]*/')
 ), pending AS (
   SELECT m.* FROM grouped m WHERE NOT EXISTS(SELECT 1 FROM pos.checkout_candidate_documents d WHERE d.organization_id='paanagam' AND d.outlet_id='branch_valayapatty' AND d.collection_path='posInventory/branch_valayapatty/productionCommands' AND d.document_id=m.key) ORDER BY m.received_at DESC LIMIT 50
 ) SELECT coalesce(jsonb_agg(jsonb_build_object('key',key,'message',message,'receivedAt',received_at)),'[]'::jsonb) FROM pending);
END $function$;
REVOKE ALL ON FUNCTION pos.wa_batch_drafts_v1(uuid,bigint,text,text,text,bytea) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION pos.wa_batch_drafts_v1(uuid,bigint,text,text,text,bytea) TO paanagam_pos_runtime;
COMMIT;
