# POS source-only handoff — PR #77

Target repository: `baanusiv-ui/paanagam-ai-pos`
Inspected main: `0447e74e29e92220854a05daf6d554c6d1dc5c77`
Inspected PR #77 head: `5102e96a34246a9369db8ca83502fe7773f67141`

## Scope and application

Additive patch only; no remote commits, merge, deployment, production SQL or real data. This environment contains fetched repository source snippets, not a full authenticated clone. Before applying, recheck PR #77's actual head, inspect concurrent edits, and use `git apply --check` first. The patch does not modify existing live routes or release holds. All newly added modules remain unmounted and disabled until an explicit integration review. The existing OAuth preview and required MFA remain unchanged.

### Authentication additions

- `supabase-runtime/google-owner-http.mjs`: exact HTTPS origin, same-origin POST/JSON, strict request fields, HttpOnly Secure SameSite cookie, no-store responses, bounded parser and per-instance request budget. Integrate with existing `createGoogleChallenge`, `publicGoogleChallenge`, `createGoogleOwnerStore`, and `createGoogleProofExchange`; inject a trusted store and exchange rather than creating a parallel database or token-verification mechanism. Configure the rate limit and add shared/per-client abuse prevention before exposing a route. The per-instance global budget is only a safety cap, not production distributed rate limiting. Mount before any broader body parser and suppress all credential/body logging. Keep allowed origin configured explicitly, never from Host or forwarded headers. Old browsers without Sec-Fetch-Site may need the existing MFA fallback.
- `supabase-runtime/google-owner-authorization.mjs`: strict MFA remains default; optional branch consults the existing verified session broker, admits only exact scoped owner at actual AAL1, marks `authenticationMethod: google_session`. No AAL2 fabrication. It preserves strict owner authorization and does not accept request-provided evidence. This is a staging adapter, not an authorization change for existing POS routes. The flag must be an explicitly validated server config (default `required`). Restart/reload on policy change and validate current binding on every request.
- `supabase-runtime/google-owner-browser.mjs`: fetches challenge, passes the returned hashed nonce to GIS, accepts one credential, exchanges it through the same-origin server, then uses the existing isolated Supabase SDK session storage. No UI has been mounted. The login controller must reconcile auth state and call the verified session endpoint after installation. Expired proof must require fresh sign-in or existing MFA; do not automatically grant access on token refresh.

### Outstanding authentication integration gates

1. Pin an approved Google signature-verification library in the isolated runtime with a matching lockfile and test real signature/issuer/audience/nonce checks. Before the Supabase token exchange, verify exact approved Google owner email AND immutable linked Google subject from trusted server evidence, so a foreign Google account cannot provision a user. Do not accept only generic OAuth AMR or linked account metadata. Retain the existing server-side identity/session checks after exchange.
2. Review the existing broker proposal and real PostgreSQL fixture results; apply no hosted SQL without a separate exact approved migration/recovery plan. Add bounded retention/pruning and rate limits, verify grants/forced RLS and runtime role isolation. Do not grant auth table access or cross-app privileges.
3. Mount the HTTP boundary and real verifier in the runtime only under the opt-in configuration and after broker readiness checks. Add GIS button and narrow CSP origins, CSRF/browser tests, error/expiry/recovery behavior. Verify sessionStorage, no service-worker caching, signout and refresh behavior. Preserve fallback MFA login and do not alter authenticator factors.
4. Integrate actual owner policy explicitly into session routing/UI and every approved ordinary owner operation; existing `createOwnerOnlyAuthorization`, `staffAuthorization`, `allowsRegisterSession`, finance, cashier, purchase, desktop and expenses routes still have AAL checks. Never replace them mechanically or pass an invented AAL2. Staff administration, terminal enrolment/replacement/revoke, and other high-risk actions remain step-up MFA until individually reviewed and owner policy clarified. Keep manager and cashier/inventory rules unchanged. Test password, foreign identity, replay, expiry, revocation, wrong outlet, staff escalation and rollback in a full repository fixture. No commercial billing unlock.

### Inventory/costing addition

- `src/services/pos-approved-recipe-projection.mjs`: proposed private PBOS projection of uniquely approved finished-product recipe IDs/version/yield, flat ingredient quantities/units, loss percentages and POS master rates only when status is VERIFIED_GRN and the rate is finite and nonnegative. Source records must be trusted, outlet-scoped and reconciled by the eventual caller. Null preserves missing rate; verified zero is retained. Multiple approved recipes, nested/optional/substitution/variant/packaging complexity are flagged instead of silently costing. No supplier/contact/raw documents, stock or pricing writes. It does not independently validate purchase provenance or calculate recipe cost, FIFO, conversions or publish data. The existing aggregate economics contract remains unchanged. Review a versioned private exchange contract with PBOS and existing POS unit conversion/cost engines before publishing; add scoped grants and schema proposals separately. No public API exposure.

## Tests and evidence

Run locally from repository root:

```
node --test tests/google-owner-integration-local.check.mjs tests/pos-approved-recipe-projection.check.mjs
node --check supabase-runtime/google-owner-http.mjs
node --check supabase-runtime/google-owner-authorization.mjs
node --check supabase-runtime/google-owner-browser.mjs
node --check src/services/pos-approved-recipe-projection.mjs
```

Actual isolated result: 9 tests passed; all added .mjs files passed syntax checks. All test identities, tokens and rates are synthetic. The tests use injected mock collaborators, not live OAuth, Supabase, Express, GIS, or a full checkout. Full application lint, build, CI, database replay and operational acceptance were not executed for this patch. Integrate tests into the existing PR CI only after review. Prior PR #77 CI does not cover these new files.

## Recommended PR structure

1. PR #77: reviewed HTTP/browser/authorization seams plus real verifier, broker readiness, UI and route integration; source review before approval of any database change. Keep policy disabled by default.
2. Separate POS/PBOS costing projection contract PR: review only the proposed projection, extend existing exchange without changing current contract or authority, add synthetic reconciliation and security tests, review approved migration separately.
3. Separate inventory/cashier/finance/desktop/integrations PRs after reviewing existing implementation and acceptance evidence. Do not fabricate ingredients, prices, GRN, physical stock or completed payments. Existing inventory release hold remains intact.
