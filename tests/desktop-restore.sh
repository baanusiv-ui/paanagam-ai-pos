#!/bin/sh
# Invoked inside the ephemeral postgres:17 Actions service only.
set -eu
umask 077
test "${GITHUB_ACTIONS:-}" = true
test "${POSTGRES_DB:-}" = paanagam_exchange_ci
export PGHOST=/var/run/postgresql PGUSER=postgres
src=paanagam_exchange_ci
case "$1" in
 before) dest=pos_before_restore ;;
 after) dest=pos_after_restore ;;
 *) exit 2 ;;
esac
dir=$(mktemp -d)
cd "$dir"
sql() { psql -X -v ON_ERROR_STOP=1 -Atq -d "$1" -c "$2"; }
test "$(sql "$src" "select current_database() where inet_server_addr() is null")" = "$src"
pg_dump -Fc -d "$src" -f ledger.dump
sha256sum ledger.dump > ledger.sha256
sha256sum -c ledger.sha256
# Ephemeral synthetic key only. No production credentials or data.
openssl req -x509 -newkey rsa:3072 -nodes -keyout drill.key -out drill.crt -days 1 -subj /CN=disposable-ci 2>/dev/null
openssl cms -encrypt -binary -aes-256-cbc -outform DER -in ledger.dump -out ledger.cms drill.crt
openssl cms -decrypt -binary -inform DER -in ledger.cms -recip drill.crt -inkey drill.key -out recovered.dump
cmp ledger.dump recovered.dump
echo "Encrypted archive round trip verified"
createdb -T template0 "$dest"
pg_restore --single-transaction --exit-on-error -d "$dest" recovered.dump
manifest() {
 sql "$1" "select quote_ident(schemaname)||'.'||quote_ident(tablename) from pg_tables where schemaname='pos' order by tablename" > tables
 while read -r tab; do
  sql "$1" "select '$tab',count(*),md5(coalesce(string_agg(to_jsonb(t)::text,chr(10) order by to_jsonb(t)::text),'')) from $tab t"
 done < tables
}
manifest "$src" > expected
manifest "$dest" > restored
test -s expected
cmp expected restored
echo "$1 restore verified $(wc -l < expected) POS tables"
if test "$1" = before; then
 psql -X -v ON_ERROR_STOP=1 -q -d "$dest" -f /tmp/desktop.sql
 manifest "$dest" > migrated
 grep -v '^pos.desktop_' migrated > preserved
 cmp expected preserved
 echo 'All original POS rows unchanged after restored migration'
else
 test "$(sql "$dest" 'select count(*) from pos.desktop_ack')" = 4
 test "$(sql "$dest" "select count(*) from pg_tables where schemaname='pos' and tablename like 'desktop_%' and rowsecurity")" = 7
 psql -X -v ON_ERROR_STOP=1 -q -d "$dest" <<'SQL'
begin;
set local role paanagam_pos_runtime;
do $$
declare a pos.desktop_ack;
begin
 select * into strict a from pos.desktop_ack limit 1;
 begin
  insert into pos.desktop_ack(organization_id,outlet_id,device,id,proof)
  values(a.organization_id,a.outlet_id,gen_random_uuid(),a.id,a.proof);
  raise exception 'cross-PC replay accepted';
 exception when unique_violation then null; end;
 begin
  insert into pos.desktop_delivery(organization_id,outlet_id,event,kind,business_day)
  values(a.organization_id,a.outlet_id,gen_random_uuid(),'menu',current_date);
  raise exception 'orphan job accepted';
 exception when foreign_key_violation then null; end;
 begin
  insert into pos.desktop_ack(organization_id,outlet_id,device,id,proof)
  values(a.organization_id,'foreign',a.device,gen_random_uuid(),a.proof);
  raise exception 'tenant escape';
 exception when insufficient_privilege then null; end;
 begin
  delete from pos.desktop_history;
  raise exception 'history mutable';
 exception when insufficient_privilege then null; end;
 begin
  insert into pos.desktop_verified_upi default values;
  raise exception 'runtime can create payment proofs';
 exception when insufficient_privilege then null; end;
end $$;
rollback;
SQL
 echo 'Restored ACKs, role restrictions, replay and queue integrity verified'
fi
