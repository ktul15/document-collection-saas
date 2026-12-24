# Issue #29 validation — client-aware membership constraints

Local validation on 2026-12-24, macOS arm64, Node 24.21.0/npm 11.19.0, Prisma 7.10.1, marked native PostgreSQL 18 cluster. Implementation is on `feature/29-client-membership-constraints`; not yet committed/merged. GitHub issue #28 was verified closed and dev was updated before branching. #29 project status is In Progress.

## Changes and evidence

Client businesses now persist independently of contacts, with bounded metadata, archive state, tenant composite keys/indexes and restrictive relations. CLIENT membership requires a same-tenant client; OWNER/STAFF forbid clientId. Revoked rows retain scope and organization/user uniqueness. Two additive migrations separate enum commit from CHECK usage; initial M1 SQL is unchanged. No new API endpoint, environment variable, dependency or lockfile change.

The guarded runner checks clean replay, unchanged redeploy and populated historical-M1 upgrade before tests. Synthetic user/organization/session values and owner membership identity/scope are preserved. Cleanup includes clients explicitly without CASCADE. All schema resets are limited to the exclusively locked marked test database; no development reset was performed. Create-only migration generation used the existing guarded shadow/development workflow and did not apply the new drafts to development.

## Commands and results

- `npm run db:check`: authenticated local readiness passed.
- `npm run db:prepare-tests`: marked resources prepared successfully.
- `npm run prisma:new -- client_membership_constraints`: create-only draft generated, then reviewed/split and custom SQL checks added.
- `npm run prisma:format`, `npm run prisma:validate`, `npm run prisma:generate`: passed; ignored client regenerated.
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run format:check`: passed.
- `npm run test:unit`: 12 infrastructure + 21 web + 53 API tests passed. Initial sandboxed attempt failed on socket EPERM; rerun with local socket permission passed without code changes.
- `npm run test:integration`: 58 tests across five files passed, including new role/client, tenant, lifecycle, deletion, rollback and concurrency cases; clean replay/no-op/populated upgrade passed.
- `npm run test:browser:install`, `npm run test:e2e`: pinned Chromium available; one real mobile registration/session/login/logout smoke passed with successful test cleanup.

## Limits and pending delivery

Structural integrity does not establish HTTP tenant authorization. Reactivation/archive eligibility and internal-note filtering are documented contracts for #31–#33; client CRUD and UI remain deferred. No performance or production-security claim. No main promotion/deployment.

Mandatory senior review and user fix selection precede staging/commit. Actual PR CI, merge to dev, issue closure and Done transition remain pending and must be recorded after they occur. Local checks do not substitute for Ubuntu CI evidence.

## Pre-commit review fixes

The senior-code-reviewer reviewed all 13 changed/new files. The user selected all four findings for correction: whitespace-aware client checks with tab/newline negative tests; refreshed data-model baseline and migration links; rollback proof of successful client insertion followed by the specific Prisma check-constraint error; full historical membership snapshot including timestamps, excluding only the added clientId column. These changes are applied. The tightened rollback assertion initially expected P2004; the pinned Prisma adapter reports P2039 for this CHECK violation, so the assertion now uses the observed P2039 code. This failed attempt was a test-expectation mismatch, not a persistence failure.

After the selected fixes, all 58 integration tests and lint/typecheck/format checks passed again. Final Chromium smoke passed again. Senior reviewer re-reviewed all 13 changed/new files and verified all four corrections with no remaining findings. Staging/commit is permitted by the completed review and user selection.
