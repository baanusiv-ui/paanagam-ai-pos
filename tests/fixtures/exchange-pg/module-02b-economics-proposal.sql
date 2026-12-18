-- Pending migration proposal. Rehearse on disposable PostgreSQL only.
-- Existing v1 snapshots remain readable; NULL means extension not published.
create function pos_pbos_exchange.valid_economics(p_data jsonb,p_demand jsonb,p_gross bigint)
returns boolean language plpgsql immutable security invoker set search_path='' as $f$
declare r jsonb; n numeric; c numeric; a numeric; f numeric; y numeric; k text;
 seen text[]:=array[]::text[]; total numeric:=0;
begin
 if p_data is null then return true; end if;
 if jsonb_typeof(p_data) is distinct from 'object' then return false; end if;
 if (select count(*) from jsonb_object_keys(p_data))<>2 or jsonb_typeof(p_data->'items') is distinct from 'array' or jsonb_typeof(p_data->'bomReadiness') is distinct from 'array' then return false; end if;
 if jsonb_array_length(p_data->'items')<>jsonb_array_length(p_demand) or jsonb_array_length(p_data->'items')>10000 or jsonb_array_length(p_data->'bomReadiness')>1000 then return false; end if;
 for r in select value from jsonb_array_elements(p_data->'items') loop
  if jsonb_typeof(r) is distinct from 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(r))<>5 or jsonb_typeof(r->'productId') is distinct from 'string' or jsonb_typeof(r->'grossUnitsSold') is distinct from 'number' or jsonb_typeof(r->'costedUnits') is distinct from 'number' or jsonb_typeof(r->'postedLineTotalPaise') is distinct from 'number' or coalesce(jsonb_typeof(r->'recordedFifoCostPaise'),'missing') not in ('number','null') then return false; end if;
  k:=r->>'productId'; n:=(r->>'grossUnitsSold')::numeric; c:=(r->>'costedUnits')::numeric; a:=(r->>'postedLineTotalPaise')::numeric; f:=(r->>'recordedFifoCostPaise')::numeric;
  if k !~ '^[A-Za-z0-9_.:-]{1,200}$' or k=any(seen) or n<>trunc(n) or n<1 or n>9007199254740991 or c<>trunc(c) or c<0 or c>n or a<>trunc(a) or a<0 or a>9007199254740991 or (c=n)<>(f is not null) or (f is not null and (f<>trunc(f) or f<0 or f>9007199254740991)) then return false; end if;
  if not exists(select 1 from jsonb_array_elements(p_demand) d where d->>'productId'=k and (d->>'grossUnitsSold')::numeric=n) then return false; end if;
  seen:=array_append(seen,k); total:=total+a;
 end loop;
 if total<>p_gross then return false; end if;
 seen:=array[]::text[];
 for r in select value from jsonb_array_elements(p_data->'bomReadiness') loop
  if jsonb_typeof(r) is distinct from 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(r))<>4 or jsonb_typeof(r->'productId') is distinct from 'string' or jsonb_typeof(r->'approvedRecipeCount') is distinct from 'number' or jsonb_typeof(r->'unverifiedIngredientCount') is distinct from 'number' or coalesce(jsonb_typeof(r->'recipeYieldPortions'),'missing') not in ('number','null') then return false; end if;
  k:=r->>'productId'; n:=(r->>'approvedRecipeCount')::numeric; c:=(r->>'unverifiedIngredientCount')::numeric; y:=(r->>'recipeYieldPortions')::numeric;
  if k !~ '^[A-Za-z0-9_.:-]{1,200}$' or k=any(seen) or n<>trunc(n) or n<1 or n>1000 or c<>trunc(c) or c<0 or c>500*n or (y is not null and (n<>1 or y<>trunc(y) or y<1 or y>9007199254740991)) then return false; end if;
  seen:=array_append(seen,k);
 end loop;
 return true;
end;
$f$;
revoke all on function pos_pbos_exchange.valid_economics(jsonb,jsonb,bigint) from public,anon,authenticated,service_role;
grant execute on function pos_pbos_exchange.valid_economics(jsonb,jsonb,bigint) to paanagam_pos_runtime;
alter table pos_pbos_exchange.candidate_snapshots add column economics jsonb,
 add constraint candidate_economics_reconciled check(pos_pbos_exchange.valid_economics(economics,product_demand,gross_collected_paise));
grant insert(economics) on pos_pbos_exchange.candidate_snapshots to paanagam_pos_runtime;
comment on column pos_pbos_exchange.candidate_snapshots.economics is 'Optional candidate posted line totals and recorded FIFO coverage, plus BOM master readiness as of publication; not net SKU revenue, not actual recipe costing or profitability. NULL means unavailable.';
