# Invitation-only Supabase Auth candidate

Paanagam Cloud uses verified email/password for invited staff, Google OAuth for administrators, and TOTP MFA for privileged roles. No phone OTP or SMS provider. Owner reports public signup disabled; verify the managed setting and anonymous sign-in setting before production. Do not create accounts automatically or grant owner by email alone.

The candidate adapter in src/security/supabase-membership-guard.mjs accepts only claims returned by a trusted server-side supabase.auth.getClaims(token) verifier. It checks project issuer, authenticated audience, token expiry, session ID and application-specific organization/outlet. The private SQL resolver verifies current active membership, verified email, account state, session existence, session expiry and TOTP for privileged roles. This adapter is not connected to live routes. Its injected verifier must be backed by the official SDK and its database connection must be explicitly scoped; no global database admin credentials in the app. No direct client grants to private schemas.

Run node --test tests/supabase-membership-guard.check.mjs. These mocked tests are not a real OAuth or database-session acceptance test.

Before enabling a candidate: configure Google OAuth in the project dashboard, verify redirect allowlists, provision owner using supported admin invite/create, verify email and enroll MFA, explicitly approve owner UUID and outlet membership, configure narrowly scoped runtime database role and preserve existing app RBAC. Test revoked session, revoked membership, cross-app/outlet denial, MFA downgrade, expired token, offline recovery and staff onboarding. Keep Firebase login intact until controlled cutover.
