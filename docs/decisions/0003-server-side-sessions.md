# ADR 0003: Opaque server-side sessions

**Status:** Accepted design; session implementation deferred to M2.  
**Source:** Specification FR-01 and sections 4, 9, and 12; issue #1.

## Context

Memberships can be revoked and users can switch workspaces. Authorization must reflect current membership rather than trust browser-supplied roles or stale claims.

## Decision

Use an unpredictable opaque session token in a cookie and persist its hash, user reference, expiry, and lifecycle metadata in PostgreSQL. Never log raw tokens or return password hashes. Resolve active membership on protected calls instead of treating the session as a permanent role grant.

Rotate the session on login; invalidate it on logout/reset. Check expiry on every authenticated request independently of cleanup. Production cookies use HttpOnly, Secure, appropriate SameSite, and deliberately scoped path/domain settings. Protect cookie-authenticated mutations with verified Origin and a suitable CSRF-token mechanism. Prefer one frontend/API origin and narrowly configured credentialed CORS where needed.

M1 implements registration validation, established-library password hashing (Argon2id or bcrypt with documented parameters), and transactional creation of user, organization, and owner membership. M1 registration returns safe creation data without issuing a session. M2 completes login/logout, session establishment after registration, current-user lookup, revocation, invitations, and applicable password-reset behavior. M2 must deliver invitation/reset emails asynchronously through the minimal durable notification foundation in ADR 0004; do not wait for M5 reminders or send email inline in API requests.

## Consequences

Session lookup and revocation require persistence access; safe token handling and cleanup need tests. The session schema in #5 does not mean authentication is functional. FR-01 and session-established onboarding stay incomplete through M1. Do not expose business endpoints before the required authentication and membership checks exist.

## Validation

Issue #6 tests atomic registration and safe password handling. M2 must test session expiry/rotation/logout, revocation on subsequent calls, CSRF, organization/client isolation, and asynchronous invitation/reset delivery including retry and stale-job handling. No session flow is implemented or tested by this ADR.
