# Issue #28 implementation validation

Date: 2026-12-24. Branch: `feature/28-secure-sessions`, from updated dev `082dc24`. Issue #28 is In Progress. No commit, PR, merge or completed issue is claimed before mandatory senior review/user fix selection.

## Delivered behavior on this branch

- Registration atomically creates identity/workspace/owner/session and sets a host-only cookie after commit; only email-constraint uniqueness maps to duplicate-email errors.
- Login, logout and current-user/workspace APIs use opaque hash-backed sessions, absolute expiry, fresh account/membership lookup and generic credential failures. Concurrent login rotations and credential replacement coordination use transactions/User-row locking.
- Anonymous/authenticated signed-double-submit CSRF bootstrap, exact Origin checks, cookie ambiguity handling, strict payloads, bounded password work and per-IP/process auth limits.
- Registration browser transport includes CSRF/cookies and confirms `/auth/me` before claiming signed-in success. Full login/workspace UI remains #35.
- Required private CSRF secret and optional absolute TTL are validated. Test fixtures/API runners generate isolated secrets; inherited secrets are removed from build/browser environments and explicit API secrets are redacted. No migration or generated client is committed.

## Automated verification actually run

Node v24.21.0 / npm 11.19.0, using the existing marked local PostgreSQL 18 cluster. Test commands used only the guarded disposable test database; development data was not reset.

| Command | Result |
|---|---|
| `npm install --workspace @document-collection/api --save-exact csrf-csrf@4.1.0 cookie-parser@1.4.7` and dev types `@types/cookie-parser@1.4.10` | Pinned dependencies/root lockfile updated; install audit reported zero vulnerabilities. |
| `npm run db:status` | Authenticated SQL/readiness of the existing marked cluster passed. |
| `npm run db:prepare-tests` | Marked test/shadow resources prepared without resetting development data. |
| `npm run test:unit` | Post-review `npm test` passed 12 infrastructure, 21 web and 53 API deterministic tests (86 total), followed by the 42 PostgreSQL tests (128 tests excluding browser smoke). |
| `npm run test:integration` | Final guarded run, repeated in post-review `npm test`, passed 42 real PostgreSQL tests across four files, including registration atomicity, session insertion rollback, constraint mapping, concurrent rotation, shared password-work capacity and both login/credential-replacement orderings. |
| `npm run test:e2e` | Post-review production web/API builds and one real Chromium mobile registration/reload/login/logout smoke passed; test database cleanup passed. Existing pinned Chromium was available; no browser installation was needed. |
| `npm exec --workspace @document-collection/api -- vitest run tests/sessions.test.ts` | All eight HTTP session/CSRF tests passed after hardening duplicate-cookie name whitespace normalization. This is a database-independent targeted unit check, not a substitute for guarded DB/browser runners. |
| `npm run lint` | Passed, including the final cookie hardening. |
| `npm run typecheck` | Passed. |
| `npm run format:check` | Passed. |
| `npm run prisma:validate` | Passed with the unchanged schema. |
| `npm run prisma:generate` | Passed with pinned Prisma 7.10.1; output remains ignored. |

The first guarded DB run caught Prisma adapter constraint metadata differing from the guessed field target; matching the named normalized-email index fixed duplicate registration while session collisions still roll back without a false email error. Earlier sandboxed tests could not bind localhost; final suites ran with required local-socket access and passed. No failing checks are waived.

## Security and concurrency evidence

HTTP tests reject wrong/missing/null Origin, missing/foreign/stale proof, cross-site bootstrap, duplicate/malformed cookie values, expired anonymous context and role-injection payloads before password work. They check production Host/Secure/HttpOnly/Lax attributes and matching clears, anonymous idempotent logout, multi-tab bootstrap reuse and spoofed-forwarded-IP limits. PostgreSQL tests validate current user status, revoked memberships and zero-workspace identity, old-cookie denial, token hashing/expiry without cleanup, all-or-nothing session insertion and live logout. Synchronization barriers test login paused after verification while credentials and sessions change under the same User-row lock; reverse ordering verifies previously issued sessions are revoked. This tests the future reset coordination contract, not a reset API implementation.

## Limitations and review gate

Full auth/workspace UI (#35), role/resource authorization (#31), CLIENT relation (#29), audit persistence (#30), invitations/reset APIs (#33/#34), email/expiry cleanup worker (#16) and business/file workflows remain unimplemented. Production cookie headers are tested; external TLS/proxy/multi-instance deployment is not. Limits are process-local with trust proxy false. The worker remains idle. No real client documents, mail provider, SMTP setup or production credentials were used.

Required local setup change: add a private 64-lowercase-hex `CSRF_SECRET` to the ignored root `.env` using README instructions (provisioned privately for this local checkout without printing it or changing DB credentials); both API/worker validate shared runtime config. Do not overwrite generated DB credentials or use example placeholders. A compiled local API smoke on free port 4328 then passed readiness and anonymous `/auth/me` 401 using root private config, with orderly process shutdown and no development data writes. The test/browser runners need no developer or repository CI secret. CI workflow itself requires no change because the existing commands invoke these isolated fixtures/runners.

Senior-code-reviewer review of every changed file and user selection of every reported fix must precede staging/commit. Actual feature PR CI must then be inspected before merge, dev push, issue closure and Done card. `git diff --check` and changed-document local-link/fence checks passed. Final lint/typecheck/format also passed after cookie-name normalization hardening. The initial senior review covered all 39 then-changed files and reported three findings; user selected all on 2026-12-24. Bootstrap failures now retain safe metadata and explicitly report no POST submission, with six added web regression cases; current test/smoke/checklist documentation and availability copy are reconciled. Routes.tsx is additionally changed by the selected copy fix. Final senior-code-reviewer review covered all 40 changed/new files and reported **no findings** after confirming all three user-selected fixes; no CI result is claimed yet.


## Selected review fixes and completion inventory

User selected all three findings before staging: separate bootstrap failure from POST ambiguity (including safe 429/Retry-After/request ID and no-submission tests); reconcile current verification/M1 completion docs; distinguish authenticated registration from deferred sign-in/workspace UI. Final senior-review/CI results are recorded in the feature PR and issue closure evidence when available.

**Why:** Enable secure persistent owner authentication before later M2 tenant/client workflows.

**What:** Implement register-session/login/logout/me and CSRF bootstrap; preserve real browser registration and safe failure messages.

**How:** Existing four-table schema/shared pool, short transactions, User-row credential recheck, hash-only opaque tokens, pinned signed-double-submit/cookie libraries, shared bounded password work and isolated test secrets. No migration or production services added.

Every changed/created repository file:
- `.env.example`: document required private CSRF secret and optional absolute session lifetime.
- `README.md`: update startup secret generation, available auth behavior and current verification guidance.
- `apps/api/package.json`: pin CSRF/cookie dependencies and cookie parser types.
- `package-lock.json`: lock the added dependency versions in the root workspace lockfile.
- `apps/api/src/app.ts`: inject session services into auth routes while preserving independent health routes.
- `apps/api/src/config/environment.ts`: validate CSRF secret, bounded TTL and supported origin configurations.
- `apps/api/src/middleware/errors.ts`: add safe auth/CSRF/media error codes and generic validation/rate-limit text.
- `apps/api/src/modules/auth/password.ts`: add a precomputed synthetic dummy hash for unknown/disabled login verification.
- `apps/api/src/modules/auth/password-work.ts`: share bounded password-work capacity across registration and login.
- `apps/api/src/modules/auth/login-schema.ts`: validate strict normalized email and exact password bytes.
- `apps/api/src/modules/auth/session-token.ts`: generate opaque tokens, validate encoding and hash stored bearers.
- `apps/api/src/modules/auth/session-store.ts`: provide the shared User-row lock and conditional presented-session revocation.
- `apps/api/src/modules/auth/session-service.ts`: implement safe identity lookup, locked login issuance/rotation and durable logout.
- `apps/api/src/modules/auth/security.ts`: implement cookie handling, Origin checks and anonymous/authenticated CSRF bindings.
- `apps/api/src/modules/auth/registration-service.ts`: issue grants through the shared password-work gate.
- `apps/api/src/modules/auth/registration-store.ts`: atomically create/revoke sessions with registration and narrow email constraint mapping.
- `apps/api/src/modules/auth/routes.ts`: expose CSRF/login/logout/me and guarded registration with auth limits.
- `apps/api/src/server.ts`: compose registration and session services using the shared pool and work gate.
- `apps/api/tests/config.test.ts`: cover required secret, lifetime and invalid-origin validation.
- `apps/api/tests/helpers.ts`: supply isolated auth config and typed session test dependencies.
- `apps/api/tests/registration.test.ts`: update registration HTTP/service checks for CSRF, sessions and password capacity.
- `apps/api/tests/sessions.test.ts`: cover cookie/CSRF rejection, binding/expiry, attributes, logout and auth limits.
- `apps/api/tests/integration/registration.test.ts`: verify authenticated registration and existing rollback/duplicate contracts against PostgreSQL.
- `apps/api/tests/integration/sessions.test.ts`: exercise persistence, isolation projections, expiry, rotation, rollback and credential/login races.
- `apps/api/tests/support/http.ts`: provide real CSRF-bootstrap registration request support for tests.
- `apps/api/tests/support/postgres.ts`: provide a process-local generated CSRF secret to guarded test app config.
- `apps/api/tests/e2e/registration.spec.ts`: verify real mobile registration session, reload identity and login/logout lifecycle.
- `apps/web/src/api/registration.ts`: bootstrap CSRF, submit cookies/proof, confirm identity and preserve preparation/submission errors.
- `apps/web/src/app/Routes.tsx`: distinguish working authenticated registration from deferred sign-in/workspace screens.
- `apps/web/src/features/auth/RegisterPage.tsx`: show confirmed/unconfirmed session and accurate pre-submission failure feedback.
- `apps/web/tests/registration.test.tsx`: cover credentialed transport, session messaging and bootstrap failures without POST.
- `infra/postgres/browser-tests.js`: inject an isolated generated CSRF secret only into the test API process.
- `infra/postgres/test-processes.js`: strip inherited CSRF secrets and redact explicitly injected test API secrets.
- `infra/postgres/test-processes.test.js`: verify child-environment secret exclusion and output redaction.
- `docs/api.md`: document endpoint, CSRF, cookie, config, limits and concurrency contracts.
- `docs/data-model.md`: record use of the unchanged Session table for the implemented lifecycle.
- `docs/decisions/0003-server-side-sessions.md`: record session/CSRF implementation choices and future reset lock contract.
- `docs/implementation-checklist.md`: mark M1 handoff complete and identify implemented session versus remaining M2 scope.
- `docs/testing/README.md`: describe current real session smoke and auth/concurrency/secret-isolation coverage.
- `docs/planning/m2/validation-issue-28.md`: record exact checks, selected fixes, limitations and this file inventory.
