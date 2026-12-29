# Disposable PostgreSQL exchange test fixtures

Six exact migration copies from the shared canonical PBOS ledger at commit b730a61b13a930d95510efa3ff86e4e2e91c3045. Test-only inputs, not an independent migration history. Do not apply them to Paanagam Cloud. The GitHub Actions service runs on loopback only with synthetic data and ephemeral credentials. The test adds a temporary POS source SELECT grant in that disposable database, which is not present in the actual Supabase project. This verifies the real pg driver, source projection, revision retry, PostgreSQL RLS and PBOS read-only access, not live data completeness or production login readiness.

The loyalty-summary.sql and loyalty-summary.mjs fixtures are exact copies of
supabase/operations-proposals/loyalty-summary.sql and src/services/loyalty-summary.mjs
from baanusiv-ui/Localboostanalysis at f2e502501bf7b26f079b868bb5a739389b231584.
The PostgreSQL test uses the corresponding PBOS router query and parser.
See [Task 11](../../../docs/POS_MASTER_CHECKLIST.md) for private source requirements.
