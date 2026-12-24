# ADR 0003: Opaque server-side sessions

**Status:** Accepted; issue #28 implements the session lifecycle portion. Remaining M2 workflows stay deferred.
**Source:** Specification FR-01 and sections 4, 9, and 12; issue #1.

## Context

Memberships can be revoked and users can switch workspaces. Authorization must reflect current membership rather than trust browser-supplied roles or stale claims.

## Decision

Use an unpredictable opaque session token in a cookie and persist its hash, user reference, expiry, and lifecycle metadata in PostgreSQL. Never log raw tokens or return password hashes. Resolve active membership on protected calls instead of treating the session as a permanent role grant.

Rotate the session on login; invalidate it on logout/reset. Check expiry on every authenticated request independently of cleanup. Production cookies use HttpOnly, Secure, appropriate SameSite, and deliberately scoped path/domain settings. Protect cookie-authenticated mutations with verified Origin and a suitable CSRF-token mechanism. Prefer one frontend/API origin and narrowly configured credentialed CORS where needed.

M1 implements registration validation, established-library password hashing (Argon2id or bcrypt with documented parameters), and transactional creation of user, organization, and owner membership. M1 registration returns safe creation data without issuing a session. M2 completes login/logout, session establishment after registration, current-user lookup, revocation, invitations, and applicable password-reset behavior. M2 must deliver invitation/reset emails asynchronously through the minimal durable notification foundation in ADR 0004; do not wait for M5 reminders or send email inline in API requests.

## Consequences

Session lookup and revocation require persistence access; safe token handling and cleanup need tests. The session schema in #5 alone did not provide authentication. Issue #28 implements authenticated registration, login/logout/me, absolute expiry, fresh membership lookup and Origin/signed-double-submit CSRF; full FR-01 still needs invitations/reset. Do not expose business endpoints before the required authentication and membership checks exist.

## Validation

Issue #6 tests atomic registration and safe password handling. M2 must test session expiry/rotation/logout, revocation on subsequent calls, CSRF, organization/client isolation, and asynchronous invitation/reset delivery including retry and stale-job handling. Issue #28 unit, guarded PostgreSQL and Chromium checks exercise registration/session atomicity, CSRF binding, live account/membership denial, rotation/logout/expiry and credential replacement versus login. The API docs describe exact cookie/config/limits; #34 must honor the tested shared User-row locking contract. Full tenant/client business isolation and durable invitation/reset delivery remain later issues.


## Implementation details — issue #28

Use pinned csrf-csrf 4.1.0 and cookie-parser 1.4.7 with a required per-environment secret. Anonymous contexts are signed and checked for 30-minute absolute expiry; authenticated proofs bind to the current session token hash. No CSRF columns/migration are needed. Production uses Host-prefixed, Secure/HttpOnly/Lax cookies without Domain; local HTTP uses unprefixed cookies. Session lifetime is absolute (seven-day default, configurable 60 seconds–30 days). Same-origin frontend/API routing is supported; broad proxy trust/cross-site cookie deployment is deferred. See the library's [configuration documentation](https://github.com/Psifi-Solutions/csrf-csrf#configuration).

The existing four tables suffice; no applied migration or generated client is edited. Registration's unique-error mapping now distinguishes the email index from session token uniqueness. Login's locked credential recheck provides the concurrency contract for future password reset without implementing reset early. Test-only API processes get generated CSRF secrets; build/browser subprocesses exclude inherited secrets. Native mail delivery remains #16; the worker remains idle.
