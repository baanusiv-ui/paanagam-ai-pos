-- Candidate install script; do not install until isolated SQL tests and release review.
begin;
create table pos_google.product_create_evidence_v1 (
 request_id text primary key check(request_id ~ '^[0-9a-f]{64}$'),
 actor uuid not null, session_id uuid not null,
 created_at timestamptz not null default clock_timestamp(), items jsonb not null
);
alter table pos_google.product_create_evidence_v1 enable row level security;
revoke all on pos_google.product_create_evidence_v1 from public, anon, authenticated, paanagam_pos_runtime;
create function pos_google.create_disabled_products_v1(uid uuid,sid uuid,deadline bigint,payload text,proof bytea)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 stamp bigint:=floor(extract(epoch from clock_timestamp()));
 ev jsonb; b pos_google.google_owner_bindings_v1%rowtype;
 data jsonb; item jsonb; rid text; ids text[]:=array[]::text[]; names text[]:=array[]::text[];
 pid text; pname text; normalized text; previous pos_google.product_create_evidence_v1%rowtype;
begin
 if payload is null or octet_length(payload)>150000 or pos_google.google_owner_proof_private_v1(
 'google-product-create-v1:pos:paanagam:branch_valayapatty:'||uid||':'||sid||':'||deadline||':'||payload,deadline,proof) is not true
 then raise exception 'Invalid product proof'; end if;
 ev:=pos_google.google_owner_evidence_private_v1(uid,sid);
 if ev is null then raise exception 'Owner session unavailable'; end if;
 select * into b from pos_google.google_owner_bindings_v1 where session_id=sid and user_id=uid
 and google_subject=ev->>'googleSubject' and verified_at between stamp-299 and stamp and expires_at>stamp for share;
 if not found or (ev->>'createdAt')::bigint not between stamp-299 and stamp then raise exception 'Recent Google verification required'; end if;
 if not exists(select 1 from pos.checkout_candidate_documents d where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty' and d.collection_path='branches' and d.document_id='branch_valayapatty' and d.body->'active'='true'::jsonb) then raise exception 'Inactive outlet'; end if;
 data:=payload::jsonb;
 if (jsonb_typeof(data)='object' and data-array['requestId','items']='{}'::jsonb
 and data->>'requestId' ~ '^[0-9a-f]{64}$' and jsonb_typeof(data->'items')='array') is not true
 then raise exception 'Invalid product batch'; end if;
 rid:=data->>'requestId';
 if jsonb_array_length(data->'items') not between 1 and 100 then raise exception 'Invalid batch size'; end if;
 perform pg_advisory_xact_lock(hashtextextended('pos:paanagam:branch_valayapatty:product-create-v1',0));
 select * into previous from pos_google.product_create_evidence_v1 e where e.request_id=rid;
 if found then
 if previous.actor=uid and previous.items=data->'items' then
 return jsonb_build_object('requestId',rid,'status','already_saved','count',jsonb_array_length(previous.items)); end if;
 raise exception 'Request conflict';
 end if;
 for item in select value from jsonb_array_elements(data->'items') loop
 if (jsonb_typeof(item)='object' and item-array['id','name','tamilName','category','pricePaise','department','taxRatePercent','taxInclusive','allergens','isVeg','packagingCostPaise']='{}'::jsonb
 and item->>'id' ~ '^prod_[a-z0-9_]{1,80}$'
 and jsonb_typeof(item->'name')='string' and length(btrim(item->>'name')) between 1 and 120
 and jsonb_typeof(item->'tamilName')='string' and length(item->>'tamilName')<=120
 and jsonb_typeof(item->'category')='string' and length(btrim(item->>'category')) between 1 and 100
 and jsonb_typeof(item->'pricePaise')='number' and item->>'pricePaise' ~ '^[0-9]{1,9}$'
 and jsonb_typeof(item->'taxRatePercent')='number' and (item->>'taxRatePercent')::numeric between 0 and 100
 and item->>'department' in ('BEVERAGE','KITCHEN','BAKERY')
 and jsonb_typeof(item->'taxInclusive')='boolean' and jsonb_typeof(item->'isVeg')='boolean'
 and jsonb_typeof(item->'packagingCostPaise')='number' and item->>'packagingCostPaise' ~ '^[0-9]{1,9}$'
 and jsonb_typeof(item->'allergens')='array') is not true then raise exception 'Invalid product fields'; end if;
 if (item->>'pricePaise')::numeric not between 1 and 100000000 or (item->>'packagingCostPaise')::numeric>100000000
 or jsonb_array_length(item->'allergens')>30 or exists(select 1 from jsonb_array_elements(item->'allergens') e where jsonb_typeof(e.value)<>'string' or length(btrim(e.value#>>'{}')) not between 1 and 80)
 then raise exception 'Invalid product metadata'; end if;
 pid:=item->>'id'; pname:=btrim(item->>'name');
 normalized:=regexp_replace(lower(pname),'[[:space:][:punct:]]','','g');
 if normalized='' or pid=any(ids) or normalized=any(names) or exists(
 select 1 from pos.checkout_candidate_documents d where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty'
 and d.collection_path='products' and (d.document_id=pid or regexp_replace(lower(d.body->>'name'),'[[:space:][:punct:]]','','g')=normalized)
 ) or exists(
 select 1 from pos.checkout_candidate_documents d cross join lateral jsonb_array_elements(d.body->'recipes') r
 where d.organization_id='paanagam' and d.outlet_id='branch_valayapatty'
 and d.collection_path='posInventory/branch_valayapatty/settings' and d.document_id='opening_catalog'
 and (r->>'id'=pid or regexp_replace(lower(r->>'name'),'[[:space:][:punct:]]','','g')=normalized)
 ) then raise exception 'Product collision'; end if;
 ids:=array_append(ids,pid); names:=array_append(names,normalized);
 insert into pos.checkout_candidate_documents(organization_id,outlet_id,collection_path,document_id,body)
 values('paanagam','branch_valayapatty','products',pid,
 jsonb_build_object('id',pid,'sku',pid,'barcode','','name',pname,'tamilName',item->>'tamilName',
 'category',btrim(item->>'category'),'pricePaise',item->'pricePaise','taxRatePercent',item->'taxRatePercent','taxInclusive',item->'taxInclusive',
 'packagingCostPaise',item->'packagingCostPaise','department',item->>'department','description','','allergens',item->'allergens',
 'isVeg',item->'isVeg','available',false,'productType','RECIPE','modifiers','[]'::jsonb));
 end loop;
 insert into pos_google.product_create_evidence_v1(request_id,actor,session_id,items) values(rid,uid,sid,data->'items');
 return jsonb_build_object('requestId',rid,'status','saved','count',cardinality(ids));
end $$;
revoke all on function pos_google.create_disabled_products_v1(uuid,uuid,bigint,text,bytea) from public,anon,authenticated;
grant execute on function pos_google.create_disabled_products_v1(uuid,uuid,bigint,text,bytea) to paanagam_pos_runtime;
commit;
