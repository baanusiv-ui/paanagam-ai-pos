-- Persistent device keys are scoped to the Valayapatty owner entry service.
-- Session tokens and authentication challenges are never stored in these tables.
create table pos_google.entry_devices_v1(
 id uuid primary key, owner_id uuid not null, subject text not null, public_key text not null,
 enrolled_at timestamptz not null default now(), revoked_at timestamptz,
 unique(public_key)
);
create unique index entry_one_phone_v1 on pos_google.entry_devices_v1(owner_id) where revoked_at is null;
create table pos_google.entry_purchase_proof_v1(
 preview text primary key, device_id uuid not null references pos_google.entry_devices_v1(id),
 owner_id uuid not null, recorded_at timestamptz not null default now(), audit jsonb not null
);
alter table pos_google.entry_devices_v1 enable row level security;
alter table pos_google.entry_purchase_proof_v1 enable row level security;
revoke all on pos_google.entry_devices_v1,pos_google.entry_purchase_proof_v1 from public,anon,authenticated,service_role,paanagam_pos_runtime;

create function pos_google.entry_key_private_v1(device uuid) returns jsonb
language sql security definer set search_path='' as $$
 select jsonb_build_object('uid',d.owner_id,'key',d.public_key)
 from pos_google.entry_devices_v1 d join auth.users u on u.id=d.owner_id
 join pos.auth_memberships m on m.user_id=u.id
 join auth.identities i on i.user_id=u.id and i.provider='google' and i.provider_id=d.subject
 where d.id=device and d.revoked_at is null and m.role='OWNER' and m.status='active'
 and m.organization_id='paanagam' and m.outlet_id='branch_valayapatty'
 and pos_google.linked_owner(u.id,i.provider_id) and u.email_confirmed_at is not null
 and u.deleted_at is null and u.is_anonymous is false and (u.banned_until is null or u.banned_until<=now())
 and (select count(*) from auth.identities j where j.user_id=u.id and j.provider='google')=1
$$;
revoke all on function pos_google.entry_key_private_v1(uuid) from public,anon,authenticated,service_role,paanagam_pos_runtime;

create function pos_google.entry_device_v1(op text,device uuid,uid uuid,sid uuid,pub text,deadline bigint,proof bytea) returns jsonb
language plpgsql security definer set search_path='' as $$
declare subject_id text; stamp bigint:=floor(extract(epoch from clock_timestamp())); ev jsonb;
begin
 if pos_google.google_owner_proof_private_v1('entry-device-v1:'||op||':'||device||':'||uid||':'||sid||':'||pub||':'||deadline,deadline,proof) is not true then raise exception 'Invalid device proof';end if;
 if op='lookup' then return pos_google.entry_key_private_v1(device);end if;
 if op not in ('enroll','revoke') then raise exception 'Invalid action';end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 select google_subject into subject_id from pos_google.google_owner_bindings_v1
 where session_id=sid and user_id=uid and google_subject=ev->>'googleSubject' and verified_at<=stamp and expires_at>stamp for share;
 if not found or ev is null then raise exception 'Fresh owner authorization required';end if;
 update pos_google.entry_devices_v1 set revoked_at=now() where owner_id=uid and revoked_at is null;
 if op='enroll' then
  if pub is null or pub !~ '^[A-Za-z0-9+/]{122}==$' then raise exception 'Invalid device key';end if;
  insert into pos_google.entry_devices_v1(id,owner_id,subject,public_key) values(device,uid,subject_id,pub);
 end if;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function pos_google.entry_device_v1(text,uuid,uuid,uuid,text,bigint,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.entry_device_v1(text,uuid,uuid,uuid,text,bigint,bytea) to paanagam_pos_runtime;

create function pos_google.entry_purchase_v1(uid uuid,device uuid,deadline bigint,payload text,proof bytea)
returns void language plpgsql security definer set search_path='' as $$
declare
 cmd jsonb; a jsonb; recs jsonb; legacy_payload text; legacy bytea; section text; rec jsonb;
begin
 if pos_google.google_owner_proof_private_v1('entry-purchase-v1:pos:paanagam:branch_valayapatty:'||uid||':'||device||':'||deadline||':'||payload,deadline,proof) is not true then raise exception 'Invalid device purchase proof';end if;
 perform 1 from pos_google.entry_devices_v1 where id=device and owner_id=uid and revoked_at is null for share;
 if not found or (pos_google.entry_key_private_v1(device)->>'uid') is distinct from uid::text then raise exception 'Device revoked';end if;
 cmd:=payload::jsonb; a:=cmd->'audit'; recs:=cmd->'records';
 if (a->>'method'='android_device' and a->>'uid'=uid::text and a->>'branchId'='branch_valayapatty'
 and a->>'previewDigest' ~ '^[0-9a-f]{64}$' and jsonb_array_length(a->'invoices')>0
 and cmd->'added'='[]'::jsonb and a->'added'='[]'::jsonb and jsonb_typeof(recs->'manifest')='object'
 and jsonb_array_length(recs->'purchaseReceipts')=jsonb_array_length(a->'invoices')) is not true then raise exception 'Purchase only';end if;
 insert into pos_google.entry_purchase_proof_v1(preview,device_id,owner_id,audit) values(a->>'previewDigest',device,uid,a);
 legacy_payload:=(cmd-'records')::text;
 select extensions.hmac(convert_to('inventory-v1:branch_valayapatty:'||uid||':'||deadline||':'||legacy_payload,'UTF8'),material,'sha256') into strict legacy from pos.owner_broker_key where singleton;
 perform pos.inventory_import_v1(uid,deadline,legacy_payload,legacy);
 foreach section in array array['lots','movements','journals','purchaseReceipts'] loop
  if coalesce(jsonb_array_length(recs->section),0)<1 then raise exception 'Missing receipt records';end if;
  for rec in select value from jsonb_array_elements(recs->section) loop
   insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body)
   values('paanagam','branch_valayapatty','posInventory/branch_valayapatty/'||section,rec->>'id',rec);
  end loop;
 end loop;
 update pos.checkout_candidate_documents set body=recs->'manifest',updated_at=clock_timestamp()
 where organization_id='paanagam' and outlet_id='branch_valayapatty' and collection_path='posInventory' and document_id='branch_valayapatty';
 if not found then raise exception 'Missing inventory';end if;
end $$;
revoke all on function pos_google.entry_purchase_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated,service_role;
grant execute on function pos_google.entry_purchase_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
