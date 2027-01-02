-- Pending additive migration proposal for POS -> PBOS candidate exchange.
-- Rehearse on disposable/isolated staging PostgreSQL only.
-- Backward compatible: existing v1 snapshots remain readable; NULL means extension not published.
--
-- Rollback (isolated staging only):
--   alter table pos_pbos_exchange.candidate_snapshots drop constraint if exists candidate_financials_valid;
--   alter table pos_pbos_exchange.candidate_snapshots drop column if exists financials;
--   drop function if exists pos_pbos_exchange.valid_financials(jsonb);

create or replace function pos_pbos_exchange.valid_financials(p_data jsonb)
returns boolean language plpgsql immutable security invoker set search_path='' as $f$
declare
  k text;
  v numeric;
begin
  if p_data is null then return true; end if;
  if jsonb_typeof(p_data) is distinct from 'object' then return false; end if;
  if (select count(*) from jsonb_object_keys(p_data)) <> 6 then return false; end if;
  if not (p_data ?& array['netCogsPaise','operatingExpensesPaise','wastageCostPaise','reportingComplete','sourceFresh','basis']) then
    return false;
  end if;
  if p_data->>'basis' is distinct from 'post_refund_ledger_only' then return false; end if;
  if jsonb_typeof(p_data->'reportingComplete') is distinct from 'boolean'
     or jsonb_typeof(p_data->'sourceFresh') is distinct from 'boolean' then
    return false;
  end if;
  foreach k in array array['netCogsPaise','operatingExpensesPaise','wastageCostPaise'] loop
    if coalesce(jsonb_typeof(p_data->k), 'missing') not in ('number', 'null') then
      return false;
    end if;
    if jsonb_typeof(p_data->k) = 'number' then
      v := (p_data->>k)::numeric;
      if v <> trunc(v) or v < 0 or v > 9007199254740991 then
        return false;
      end if;
    end if;
  end loop;
  return true;
end;
$f$;

revoke all on function pos_pbos_exchange.valid_financials(jsonb) from public, anon, authenticated, service_role;
grant execute on function pos_pbos_exchange.valid_financials(jsonb) to paanagam_pos_runtime;

alter table pos_pbos_exchange.candidate_snapshots
  add column if not exists financials jsonb,
  add constraint candidate_financials_valid check (pos_pbos_exchange.valid_financials(financials));

grant insert(financials) on pos_pbos_exchange.candidate_snapshots to paanagam_pos_runtime;

comment on column pos_pbos_exchange.candidate_snapshots.financials is
  'Optional candidate post-refund ledger financials (netCogsPaise from 5000 net of 5100 discard reclassification, operatingExpensesPaise from 6xxx excl 6600, wastageCostPaise from 5100 separate). Excludes purchases, capital, cash transfers. NULL means unavailable.';
