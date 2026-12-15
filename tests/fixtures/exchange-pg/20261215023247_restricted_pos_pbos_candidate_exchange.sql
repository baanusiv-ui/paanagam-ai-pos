create schema pos_pbos_exchange;
revoke all on schema pos_pbos_exchange from public,anon,authenticated,service_role;
create function pos_pbos_exchange.valid_rows(p_kind text,p_rows jsonb) returns boolean language plpgsql immutable security invoker set search_path='' as $f$
declare r jsonb; k text; q numeric; seen text[]:=array[]::text[];
begin
 if jsonb_typeof(p_rows) is distinct from 'array' then return false; end if;
 if p_kind='demand' then
 if jsonb_array_length(p_rows)>10000 then return false; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
 if jsonb_typeof(r) is distinct from 'object' then return false; end if;
 if (select count(*) from jsonb_object_keys(r))<>2 or jsonb_typeof(r->'productId') is distinct from 'string' or jsonb_typeof(r->'grossUnitsSold') is distinct from 'number' then return false; end if;
 q:=(r->>'grossUnitsSold')::numeric;
 if (r->>'productId') !~ '^[A-Za-z0-9_.:-]{1,200}$' or not (q>0 and q<=9007199254740991 and q=trunc(q)) then return false; end if;
 k:=r->>'productId';
 if k=any(seen) then return false; end if;
 seen:=array_append(seen,k);
 end loop;
elsif p_kind='inventory' then
 if jsonb_array_length(p_rows)>500 then return false; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
 if jsonb_typeof(r) is distinct from 'object' then return false; end if;
 if (select count(*) from jsonb_object_keys(r))<>3 or jsonb_typeof(r->'ingredientId') is distinct from 'string' or jsonb_typeof(r->'unit') is distinct from 'string' or jsonb_typeof(r->'eligibleQuantity') is distinct from 'number' then return false; end if;
 q:=(r->>'eligibleQuantity')::numeric;
 if (r->>'ingredientId') !~ '^[A-Za-z0-9_.:-]{1,200}$' or not (r->>'unit' in ('kg','g','l','ml','nos','pkt','box','tray','portion') and q>=0 and q*1000000<=9007199254740991 and q=round(q,6)) then return false; end if;
 k:=r->>'ingredientId';
 if k=any(seen) then return false; end if;
 seen:=array_append(seen,k);
 end loop;
elsif p_kind='movement' then
 if jsonb_array_length(p_rows)>5000 then return false; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
 if jsonb_typeof(r) is distinct from 'object' then return false; end if;
 if (select count(*) from jsonb_object_keys(r))<>5 or jsonb_typeof(r->'kind') is distinct from 'string' or jsonb_typeof(r->'itemId') is distinct from 'string' or jsonb_typeof(r->'unit') is distinct from 'string' or jsonb_typeof(r->'movementType') is distinct from 'string' or jsonb_typeof(r->'quantityDelta') is distinct from 'number' then return false; end if;
 q:=(r->>'quantityDelta')::numeric;
 if (r->>'itemId') !~ '^[A-Za-z0-9_.:-]{1,200}$' or not (r->>'kind' in ('ingredient','finished_product') and r->>'unit' in ('kg','g','l','ml','nos','pkt','box','tray','portion') and r->>'movementType' in ('GRN_IN','PRODUCTION_CONSUME','PRODUCTION_OUTPUT','PACKING_CONSUME','POS_CONSUME','POS_REVERSAL','WASTAGE','ADJUSTMENT') and abs(q)*1000000<=9007199254740991 and q=round(q,6) and (r->>'kind'<>'finished_product' or (r->>'unit'='nos' and q=trunc(q))) and (r->>'movementType' not in ('GRN_IN','PRODUCTION_OUTPUT','POS_REVERSAL') or q>0) and (r->>'movementType' not in ('PRODUCTION_CONSUME','PACKING_CONSUME','POS_CONSUME','WASTAGE') or q<0)) then return false; end if;
 k:=jsonb_build_array(r->>'kind',r->>'itemId',r->>'unit',r->>'movementType')::text;
 if k=any(seen) then return false; end if;
 seen:=array_append(seen,k);
 end loop;
 else return false;
 end if;
 return true;
end;
$f$;
revoke all on function pos_pbos_exchange.valid_rows(text,jsonb) from public,anon,authenticated,service_role;
create table pos_pbos_exchange.candidate_snapshots (
 organization_id text not null,
 outlet_id text not null,
 business_day date not null,
 revision integer not null check(revision>0),
 contract text not null default 'pos-candidate-snapshot-v1' check(contract='pos-candidate-snapshot-v1'),
 authoritative boolean not null default false check(not authoritative),
 production_export_allowed boolean not null default false check(not production_export_allowed),
 currency text not null default 'INR' check(currency='INR'),
 timezone text not null default 'Asia/Kolkata' check(timezone='Asia/Kolkata'),
 bills integer not null check(bills between 0 and 1000),
 refund_events integer not null check(refund_events between 0 and 1000),
 subtotal_paise bigint not null check(subtotal_paise between 0 and 9007199254740991),
 discount_paise bigint not null check(discount_paise between 0 and 9007199254740991),
 gross_collected_paise bigint not null check(gross_collected_paise between 0 and 9007199254740991),
 refund_paise bigint not null check(refund_paise between 0 and 9007199254740991),
 net_collections_paise bigint not null check(net_collections_paise between -9007199254740991 and 9007199254740991),
 net_tax_paise bigint not null check(net_tax_paise between -9007199254740991 and 9007199254740991),
 net_revenue_paise bigint not null check(net_revenue_paise between -9007199254740991 and 9007199254740991),
 product_demand jsonb not null check(pos_pbos_exchange.valid_rows('demand',product_demand)),
 raw_inventory jsonb not null check(pos_pbos_exchange.valid_rows('inventory',raw_inventory)),
 daily_movements jsonb not null check(pos_pbos_exchange.valid_rows('movement',daily_movements)),
 published_at timestamptz not null default now(),
 primary key(organization_id,outlet_id,business_day,revision),
 foreign key(organization_id,outlet_id) references pos.opening_scope(organization_id,outlet_id),
 foreign key(organization_id,outlet_id) references pbos.opening_scope(organization_id,outlet_id),
 check(discount_paise<=subtotal_paise and gross_collected_paise>=subtotal_paise-discount_paise),
 check(bills<>0 or (subtotal_paise=0 and discount_paise=0 and gross_collected_paise=0)),
 check(refund_events<>0 or refund_paise=0),
 check(gross_collected_paise-refund_paise=net_collections_paise),
 check(net_revenue_paise+net_tax_paise=net_collections_paise),
 check((bills=0)=(jsonb_array_length(product_demand)=0))
);
alter table pos_pbos_exchange.candidate_snapshots enable row level security;
alter table pos_pbos_exchange.candidate_snapshots force row level security;
revoke all on pos_pbos_exchange.candidate_snapshots from public,anon,authenticated,service_role,paanagam_pos_runtime,paanagam_pbos_runtime;
grant usage on schema pos_pbos_exchange to paanagam_pos_runtime,paanagam_pbos_runtime;
grant select on pos_pbos_exchange.candidate_snapshots to paanagam_pos_runtime,paanagam_pbos_runtime;
grant insert(organization_id,outlet_id,business_day,revision,bills,refund_events,subtotal_paise,discount_paise,gross_collected_paise,refund_paise,net_collections_paise,net_tax_paise,net_revenue_paise,product_demand,raw_inventory,daily_movements) on pos_pbos_exchange.candidate_snapshots to paanagam_pos_runtime;
grant execute on function pos_pbos_exchange.valid_rows(text,jsonb) to paanagam_pos_runtime;
create policy candidate_read on pos_pbos_exchange.candidate_snapshots for select to paanagam_pos_runtime,paanagam_pbos_runtime using(organization_id='paanagam' and outlet_id='branch_valayapatty');
create policy candidate_pos_publish on pos_pbos_exchange.candidate_snapshots for insert to paanagam_pos_runtime with check(organization_id='paanagam' and outlet_id='branch_valayapatty' and not authoritative and not production_export_allowed);
comment on table pos_pbos_exchange.candidate_snapshots is 'Immutable candidate-only POS to PBOS aggregates. Integer paise, IST day, gross product units before refunds, raw eligible stock not historical stock. No raw bills, customer/contact data, credentials, lot IDs or WhatsApp records. No production authority.';
