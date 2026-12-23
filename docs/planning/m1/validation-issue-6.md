# Issue #6 validation — owner registration

Validated on macOS on 2026-12-23 with Node 24.21.0, npm 11.19.0 and native PostgreSQL 18.1. Dependencies are pinned: argon2 0.45.3 and express-rate-limit 8.7.6. The reviewed Argon2 install script is explicitly allowed in the root npm policy.

## Checks and results

- `npm ci`: clean install, approved native hashing installation and Prisma code generation passed; audit reported zero vulnerabilities.
- `npm run build`, `npm run lint`, `npm run typecheck`, `npm run format:check`, and `git diff --check`: passed.
- `npm test`: 5 infrastructure tests and 39 API tests passed, including registration normalization/strict validation, per-IP throttling with spoofed forwarded headers, bounded concurrent hashing and capacity release, independent salts and password verification. These tests require no PostgreSQL. The initial sandboxed HTTP test attempt failed because socket binding was prohibited; rerunning with local socket access passed.
- `npm run test:integration`: 31 tests passed (26 schema checks plus 5 registration checks) against the guarded, fresh migrated PostgreSQL test database. Migration reapplication remained a no-op. Supertest exercised linked owner/user/organization persistence and defaults, real Argon2 verification with preserved password spaces, exact response field allowlists, no session/cookie issuance, invalid-input rejection, concurrent normalized duplicate requests plus repeated duplicate handling, transaction rollback, and hashing failure.
- The rollback test creates a synthetic test-only membership trigger that raises an exception after user/organization writes. The endpoint returns safe INTERNAL_ERROR, all transaction writes roll back, and the trigger/function are removed in `finally`. Fixture cleanup removes only issue-specific synthetic records. No new migration or development database reset is required.
- Temporary #4 runtime scripts passed against source/compiled API and worker: readiness/liveness, safe errors/logs, graceful shutdown, unavailable/stalled database behavior, invalid configuration, occupied API port, forced HTTP shutdown deadline, and worker cancellation during startup.

## Scope and limitations

Registration creates only an active user, organization and active OWNER membership. It does not create a session or send email. Login/logout, current-user lookup, session establishment, cookie-authenticated CSRF and complete onboarding remain M2; registration UI is outside #6. Strict validation and errors are documented in [the API guide](../../api.md).

Argon2id uses the OWASP minimum profile of 19 MiB, two iterations and parallelism one, with per-password salts and encoded parameters. No hashing benchmark or production load guarantee is claimed. Password length uses JavaScript UTF-16 units (15–128), preserves spaces and performs no silent truncation.

Rate limits are 10 attempts per socket IP per 15 minutes, including invalid attempts; `trust proxy` stays false. A separate process-local cap admits at most two registrations without queuing passwords. These controls are not coordinated across replicas and reset on restart; shared limiting and deliberate proxy configuration are prerequisites for such deployment. JSON parsing is bounded to 16 KiB and precedes route limiting. Duplicate-email conflicts intentionally disclose registration status as specified.

Linux CI/browser validation and broader shared API test orchestration remain future issues. No actual secrets or real client documents are used or committed. Senior review and user selection must precede staging/commit; GitHub remains authoritative for delivery status.
