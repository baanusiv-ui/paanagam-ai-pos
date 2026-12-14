# Paanagam POS — TESTING

> Documentation baseline, 2026-12-09. Inspected main at `365f0b70d5b5a4b7a93c79714576aa355d83fffd`. Descriptions are repository observations and target rules, not production certification. Unverified implementation details remain open.

## Commands and tools
`npm ci`, `npm audit --omit=dev`, `npm run lint` (TypeScript), `npm test`, `npm run build`; CI also runs Firestore emulator with Java 21 and Node 24. Tests include publicMenu, firestoreAuthorization, whatsappTransactional, inventoryRepairRegression.

```sh
node --test tests/firebase-config.check.mjs
firebase emulators:exec --config firebase.emulator.json --project demo-paanagam-pos --only auth,firestore "npm test -- --maxWorkers=1"
```

## Coverage priorities
Authenticated cashier → bill → validate totals and tender → persist sale → receipt outbox → delivery status. Offline interruption → recover queue without double billing. Manager → authorized refund/shift close → auditable result.

Test valid and invalid inputs, unauthenticated and forbidden requests, cross-tenant access, provider failure, replay/concurrent duplicate events, and recovery. Add focused regression tests for fixes. Do not use production credentials or send real messages during tests.

## Release gate
Report commands, exit status, test counts, commit SHA and CI link. Mark skipped/unrun checks explicitly; do not equate historical green CI with current HEAD.
