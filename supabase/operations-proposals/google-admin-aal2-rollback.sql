-- Roll back the application first. Preserve every existing login, factor and business record.
begin;
set local lock_timeout='3s';
drop function if exists pos_google.owner_admin_v1(uuid,uuid,bigint,bytea) restrict;
commit;
