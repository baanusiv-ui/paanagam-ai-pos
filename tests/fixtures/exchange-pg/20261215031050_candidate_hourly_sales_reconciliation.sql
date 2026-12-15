create function pos_pbos_exchange.valid_hourly_sales(p_rows jsonb,p_bills integer,p_refunds integer,p_gross bigint,p_refund bigint,p_net bigint)
returns boolean language plpgsql immutable security invoker set search_path='' as $f$
declare r jsonb; h numeric; b numeric; n numeric; g numeric; v numeric; c numeric;
 seen integer[]:=array[]::integer[]; sb numeric:=0; sn numeric:=0; sg numeric:=0; sv numeric:=0; sc numeric:=0;
begin
 if p_rows is null then return true; end if;
 if jsonb_typeof(p_rows) is distinct from 'array' then return false; end if;
 if jsonb_array_length(p_rows)>24 then return false; end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(r) is distinct from 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(r))<>6 or jsonb_typeof(r->'hour') is distinct from 'number' or jsonb_typeof(r->'bills') is distinct from 'number' or jsonb_typeof(r->'refundEvents') is distinct from 'number' or jsonb_typeof(r->'grossCollectedPaise') is distinct from 'number' or jsonb_typeof(r->'refundPaise') is distinct from 'number' or jsonb_typeof(r->'netCollectionsPaise') is distinct from 'number' then return false; end if;
  h:=(r->>'hour')::numeric; b:=(r->>'bills')::numeric; n:=(r->>'refundEvents')::numeric; g:=(r->>'grossCollectedPaise')::numeric; v:=(r->>'refundPaise')::numeric; c:=(r->>'netCollectionsPaise')::numeric;
  if h<>trunc(h) or h<0 or h>23 or h::integer=any(seen) or b<>trunc(b) or b<0 or b>1000 or n<>trunc(n) or n<0 or n>1000 or b+n=0 or g<>trunc(g) or g<0 or g>9007199254740991 or v<>trunc(v) or v<0 or v>9007199254740991 or c<>g-v or (b=0 and g<>0) or (n=0 and v<>0) then return false; end if;
  seen:=array_append(seen,h::integer); sb:=sb+b; sn:=sn+n; sg:=sg+g; sv:=sv+v; sc:=sc+c;
 end loop;
 return sb=p_bills and sn=p_refunds and sg=p_gross and sv=p_refund and sc=p_net;
end;
$f$;
revoke all on function pos_pbos_exchange.valid_hourly_sales(jsonb,integer,integer,bigint,bigint,bigint) from public,anon,authenticated,service_role;
grant execute on function pos_pbos_exchange.valid_hourly_sales(jsonb,integer,integer,bigint,bigint,bigint) to paanagam_pos_runtime;
alter table pos_pbos_exchange.candidate_snapshots add column hourly_sales jsonb,
 add constraint candidate_hourly_reconciled check(pos_pbos_exchange.valid_hourly_sales(hourly_sales,bills,refund_events,gross_collected_paise,refund_paise,net_collections_paise));
grant insert(hourly_sales) on pos_pbos_exchange.candidate_snapshots to paanagam_pos_runtime;
comment on column pos_pbos_exchange.candidate_snapshots.hourly_sales is 'Optional candidate-only IST hour buckets; events only; daily totals must reconcile. NULL means unavailable. Missing hours are not certified zero sales or closed hours.';
