# Issue #28 — secure sessions and authenticated registration

Status: proposed implementation plan, 2026-12-24. No feature implementation or schema changes are made by this document. Parent: [issue #28](https://github.com/ktul15/document-collection-saas/issues/28), [M2 plan](implementation-plan.md). All six senior-review fixes and owner-only organization audit history were approved by the user on 2026-12-24 and incorporated into the planning work for #27.

## Goal and boundaries

A registered owner receives a persistent authenticated session. Existing users can log in/out through the API, and authenticated callers can retrieve safe identity and accessible workspace information. Authentication checks current account/session state on every call. Browser-supplied roles and workspace IDs never establish permission.

M1 is the only prerequisite. Reuse the Session model, Argon2id parameters, registration transaction, app factory, shared Prisma/pg pool and guarded test harnesses. There is no need to wait for clients, invitations or email. Continue using separate API/worker processes; no Docker/Compose or service installation.

This planning document stays with the uncommitted planning work on `feature/27-m2-implementation-plan`. When implementation is authorized, first finish the planning review/selection workflow and integrate its docs through dev; then create `feature/28-secure-sessions` from updated dev. Do not bundle pending planning changes into the feature commit. Keep #28 Todo while only planning it.

## Proposed API contract

All routes use `/api/v1`; responses containing identity/CSRF data and all auth responses use `Cache-Control: no-store`.

| Method / route | Behavior |
|---|---|
| GET `/auth/csrf` | Bootstrap an anonymous CSRF context or return a token bound to the valid authenticated session. Return only `{ csrfToken }`; never return the session bearer token. |
| POST `/auth/register` | Preserve input validation and safe user/organization/membership response; create its session in the same transaction. Return 201 and set the cookie only after commit. |
| POST `/auth/login` | Strict normalized email/password input; return 200 with safe identity/workspaces, issue fresh cookie and invalidate the presented session atomically. |
| GET `/auth/me` | Require valid unexpired, unrevoked session and ACTIVE user. Return user identity, session expiry and active memberships/workspaces in deterministic order. |
| POST `/auth/logout` | Verify Origin/CSRF, revoke presented session and clear cookie; return 204. Valid anonymous CSRF context permits idempotent logout when no valid session remains. |

Proposed identity DTO: `user: { id, email, displayName }`, `session: { expiresAt }`, `workspaces: [{ organization: { id, name, timezone }, membership: { id, role } }]`. Never expose passwordHash, tokenHash, session identifier, raw bearer or unrelated users. A valid account with no active memberships returns an empty workspace array, not a fabricated workspace or authentication failure. #29/#31 later extend membership eligibility for CLIENT/archive state and enforce scoped permissions.

Use 422 for invalid fields, generic 401 `INVALID_CREDENTIALS` for unknown email/wrong password/disabled account, 401 `UNAUTHENTICATED` for invalid sessions, 403 `CSRF_INVALID` for failed Origin/token validation, 429 with Retry-After for limits and safe 503 for bounded capacity/database unavailability where classified. Preserve registration's explicit 409 duplicate-email behavior and document its enumeration trade-off. Replace registration-specific shared validation/rate-limit text with accurate generic messages without breaking machine-readable codes unnecessarily.

## Security decisions to implement and document

1. Generate 32 random bytes through Node's established cryptographic API, encode canonically, and persist only the SHA-256 token hash. Enforce a strict size/encoding limit before lookup; reject ambiguous duplicate session cookies. No JWT or browser token storage.
2. Absolute session lifetime: proposed default seven days, configurable positive bounded duration, maximum 30 days. Set cookie Max-Age from that lifetime; no sliding expiry or implicit renewal. Check database expiry on each authenticated request independently of eventual cleanup.
3. Production cookie: `__Host-dcs_session`, HttpOnly, Secure, SameSite=Lax, Path=/ and no Domain. Local HTTP uses `dcs_session`, HttpOnly, SameSite=Lax, Path=/ and no Domain, restricted to loopback development/test origins. Clear the same name/path/attributes on logout. Reject unsupported production origin/cookie combinations at startup. Same-origin deployment is the supported baseline; local Vite proxy preserves it. Do not add broad proxy trust or cross-site cookie support.
4. Use a maintained CSRF library's documented session-bound signed double-submit mechanism, rather than designing a signing protocol. Anonymous bootstrap sets a short-lived HttpOnly host-only context cookie and returns the associated CSRF proof; authenticated proof binds to the current opaque session. Require exact configured Origin and `X-CSRF-Token` for login, registration, logout and future authenticated mutations. Reject missing/null/mismatched Origin. Require JSON for login/register and retain existing body limits. CORS is an additional restriction, not the CSRF control.
5. Validate Origin on browser CSRF-bootstrap requests when supplied and reject cross-site Fetch Metadata. A legitimate same-origin GET may lack Origin; allow this case. Restrictive CORS, SameSite cookies and signed context binding prevent another origin from reading a usable proof. Bootstrap must not overwrite an existing valid anonymous context on every call. Bind tokens to current context so stale anonymous/authenticated tokens cannot cross the login boundary; support multiple tabs within that context. Bootstrap for a stale session clears the stale cookie and yields an anonymous context rather than granting access.
6. Configure a required CSRF secret with safe test injection and no insecure production default. Confirm the chosen library supports anonymous and authenticated binding, canonical cookie handling and current Node/Express versions; pin it and update root lockfile. Treat library suitability as a bounded implementation check, not an already verified dependency choice.
7. Preserve Argon2 password whitespace. Login accepts nonempty passwords up to the existing maximum; it must not impose new-registration minimum length on verification. Run a precomputed dummy Argon2 verification for unknown/disabled accounts through the same bounded verification path; never generate a new dummy hash per request. Do not promise perfectly equal timing.
8. Share a bounded password-work gate across registration/login in the process; preserve existing registration IP limiter and add explicit login and CSRF-bootstrap limits. Reject saturation safely rather than queueing passwords. Keep `trust proxy=false`; document process-local limits and multi-instance limitations. Never key unbounded in-memory maps by attacker-supplied email.
9. Authentication does not cache role grants. `/me` queries current ACTIVE memberships; later scoped middleware must resolve permission again for each resource call. Do not introduce client/business endpoints in this task.
10. Do not log request bodies, passwords, cookies, CSRF proofs, authorization headers or hashes; keep existing safe error/correlation logging. Security-action audit persistence/wiring belongs to #30.

## Ordered implementation steps

### 1. Freeze contracts and configuration — 0.5 hour

Define login schema, DTO/error shapes, session duration and cookie configuration, CSRF secret validation and local/prod invariants. Keep health liveness DB-independent and preserve existing startup/shutdown contracts. Supply safe placeholders and generation instructions, never committed secret values.

Expected changes: `apps/api/src/config/environment.ts`, `middleware/errors.ts`, `modules/auth/login-schema.ts`, `.env.example`, config tests; `infra/postgres/browser-tests.js`, relevant integration runner/process setup in `infra/postgres/prisma.js` and `apps/api/tests/support/postgres.ts`, plus `.github/workflows/ci.yml` where needed. Generate an isolated ephemeral test CSRF secret per runner invocation and inject it only into API processes/test config; browser code never receives the signing secret. Update all RuntimeConfig fixtures. Clean CI and browser startup must succeed without a developer `.env`, production secret or insecure default; do not print or persist the generated secret in artifacts.

### 2. Add session persistence and authentication service — 1.5 hours

Create small focused `modules/auth/session-token.ts`, `session-store.ts`, `session-service.ts` and `middleware/authentication.ts` modules. Reuse the shared Prisma client; never construct a pool per request. Keep HTTP cookie operations outside data access.

Login sequence: normalize/validate, acquire password-work slot, fetch candidate, verify Argon2 outside a database transaction, then open a short transaction and lock the User row. Re-read ACTIVE status and compare the password hash to the exact hash just verified before creating a session; fail safely if credentials changed. Revoke the presented session and insert the fresh session atomically. Concurrent login attempts presenting the same valid old session use a conditional revoke so only one succeeds; a stale attempt must not silently mint another replacement. Missing cookie allows normal fresh login; a presented invalid cookie is cleared without treating it as authenticated identity.

The User-row locking and credential revalidation contract is required for #34: reset must lock that same row before password replacement and all-session revocation. Then a login either completes first and is revoked by reset, or sees changed credentials and cannot create a session from the old password. Document and test the coordination point now; do not implement password reset here.

Logout conditionally revokes its session and remains idempotent. Authentication joins Session to current User status and rejects revoked/expired/disabled state. `/me` uses explicit safe selections and deterministic active membership lookup. Do not lock across Argon2 verification or retain secrets in retry queues.

### 3. Implement cookie and CSRF middleware — 1 hour

Add focused cookie/CSRF helpers and wire middleware in the app factory. Verify Origin and CSRF before password work or state mutation; rate-limit anonymous bootstrap. Respect CORS preflight without applying mutation checks to OPTIONS. Read-only routes never create authentication as a side effect. Return no-store responses and cookie attributes consistently, including clear operations. Provide injectable time/randomness or narrow test seams where useful; production uses established secure APIs.

### 4. Integrate registration and API wiring — 0.75 hour

Extend `registration-store.ts` so user, organization, owner membership and hashed session record commit together. Token generation occurs before the transaction; Set-Cookie occurs only after it succeeds. Failed registration/rotation leaves no partial session state. Preserve response fields and the hashing cap. Narrow Prisma P2002 mapping to the normalized-email constraint; unique session-token or other insert failures must not be reported as duplicate email. Test session insertion failure/uniqueness rollback without falsely blaming email or exposing the failed value. Update `registration-service.ts`, auth routes, `app.ts` dependency injection and `server.ts` composition without introducing a generic repository framework.

If an already-authenticated caller registers another owner account, require the current session-bound CSRF proof and revoke the presented session in the registration transaction; unrelated sessions remain untouched. Failed registration leaves the prior session valid. A response/network failure after commit cannot roll back the account: preserve honest ambiguous-outcome guidance and do not automatically retry registration.

### 5. Preserve working registration in the browser — 0.5 hour

Update `apps/web/src/api/registration.ts` to fetch CSRF proof, submit with credentials included and the CSRF header, retaining timeout/no automatic retry behavior. Keep passwords out of mutation caches/errors. Update `RegisterPage.tsx` so success reflects authenticated registration and no longer says automatic sign-in is absent. If post-submit identity confirmation fails, distinguish account creation from unconfirmed session state rather than making a false success claim. Keep full login/logout forms, session provider, workspace switcher and protected layouts in #35.

### 6. Focused regression checks and documentation — 1.75 hours

Update unit, integration, web and existing Chromium registration assertions and add the cases below as code lands. Update `docs/api.md`, session ADR, README/config instructions and an issue-28 validation record with exact results. Reuse existing guarded test processes and cleanup order; sessions must be deleted before users. No initial Prisma migration or generated client changes are expected for the chosen design. If the selected CSRF approach unexpectedly needs persistence, surface that change rather than editing applied migrations.

## Required verification cases

| Layer | Cases |
|---|---|
| Unit/HTTP | Strict login input; unknown/wrong/disabled generic response; password whitespace; work gate/rate limits; expiry boundary; malformed/duplicate cookies; no-store; clear-cookie parity; config rejection; generated test secret reaches real API process with no developer .env; no sensitive logging. |
| CSRF | Anonymous bootstrap → registration/login; authenticated bootstrap → logout; missing/wrong token or Origin; stale pre-login proof; token from another session; null Origin; preflight; bootstrap reuse and multiple tabs. |
| Real PostgreSQL | Registration creates four related records or rolls all back; failed session insert also rolls identity back; rotation revokes old token; logout/expiry/disabled denial; `/me` excludes revoked membership and returns only own workspaces; database failures reveal no internals. |
| Concurrency | Same presented session cannot rotate twice successfully; registration duplicate race remains safe; simulate credential replacement and session revocation under the User-row lock while login is paused after verification, proving no valid old-password session survives the ordering. Use synchronization barriers, not sleeps. |
| Existing web/Chromium | Registration includes CSRF/credentials, mobile form remains accessible, a real HttpOnly cookie exists, `/me` works after reload, old “not signed in” expectations are removed, duplicate registration still preserves one identity. Verify login/logout APIs from the browser context without building #35 UI. |

Use only marked test resources after reading `docs/development/local-postgresql.md`, `docs/development/prisma.md` and `docs/testing/README.md`:

```sh
npm run lint
npm run typecheck
npm run format:check
npm run test:unit
npm run prisma:validate
npm run prisma:generate
npm run db:prepare-tests
npm run test:integration
npm run build
npm run test:browser:install
npm run test:e2e
```

Record actual command results and inspect the feature PR's GitHub Actions run before merge. These are planned implementation checks; none were run as feature validation for this planning document. Browser test evidence must not publish cookies/CSRF secrets/passwords in traces or screenshots.

## Estimate, completion and deferrals

The steps total **6 hours**, matching issue #28's working estimate, versus its **3-hour share** of the original 18-hour M2 target. This includes half an hour for preserving registration's browser transport/UI. Review turnaround, CI delays and CSRF-library integration uncertainty can add effort. Do not shrink security tests to meet the target; report overruns and reconcile estimates explicitly. No GitHub estimates are changed by this plan.

Done means all four API contracts plus CSRF bootstrap work against real persistence, registration is atomic and browser-compatible, negative/concurrent cases pass, docs match behavior, and review-selected fixes are resolved. Before staging/commit, senior-code-reviewer reviews every changed file and the user selects fixes. Commit body includes `Closes #28`; merge passing work into dev, push, close #28 with branch/target evidence and move its card Done. No main promotion or deployment.

Deferred: full auth/workspace UI (#35), client schema (#29), security audit persistence (#30), scoped role/membership administration (#31), invitations (#33), configured reset (#34), cleanup job execution on the worker (#16), multi-instance limiter infrastructure, MFA/SSO and production hosting. Expiration enforcement itself is included now and never depends on cleanup. No SMTP, seed data, client business routes or file storage are needed for #28 acceptance.
