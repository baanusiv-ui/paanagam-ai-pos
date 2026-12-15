# Shared Supabase migration ledger

Paanagam Cloud is one PostgreSQL project with separate POS and PBOS schemas. The canonical migration ledger is maintained in the PBOS repository, not duplicated in POS. Verified baseline: [12 applied migrations](https://github.com/baanusiv-ui/Localboostanalysis/tree/10209b0eaffcbe052ca9112c7877d7c4f915e3ef/supabase/migrations). All 12 SQL files were compared with the live database migration history; contents match. No credentials, user identities or business records included.

Do not replay these migrations against the existing project. Use an explicitly authorized isolated rebuild target first. Future schema changes must update that ledger and recheck source/live parity. This baseline is not production approval: owner authentication, narrow runtime grants and credentials, application repository conversion and acceptance remain required.
