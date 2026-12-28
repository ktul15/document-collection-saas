# Issue #49 — authorized template management API

Branch: `feature/49-authorized-template-management-api`. Synthetic data only. No Git/GitHub mutations performed; delivery and actual PR CI inspection remain user-owned.

- [x] Owner/staff list/search/create/detail/edit/archive, bounded strict input and safe DTOs.
- [x] Atomic ordered item replacement, revision conflicts and sanitized transactional audit events.
- [x] User → Organization → Template lock contract for later active-template snapshots; no request creation added.
- [x] Unit checks and integration cases for tenant/role/session/CSRF denial, literal search, archive, rollback and contention.
- [x] Guarded PostgreSQL integration results recorded below.
- [x] Mandatory senior-code-reviewer findings, user selection of all fixes and reviewer recheck (no new findings).

## Local validation

Node 24.21.0, npm 11.19.0. Commands from repository root:

| Command | Result |
|---|---|
| `npm run lint` | Passed. |
| `npm run typecheck` | Passed both workspaces. |
| `npm run prisma:validate` | Passed existing schema; no migration changes. |
| `npm run prisma:generate` | Passed; generated client remains ignored. |
| `npm run test:unit` | Passed: 21 infrastructure, 96 web, 164 API tests. |
| `npm run build` | Passed both workspaces. |
| `npm run db:status` | Passed marked local cluster readiness/authentication. |
| `npm run test:integration` | Passed: 14 files, 188 tests; clean replay, no-op deployment and populated historical upgrades passed. |
| `npm run format:check` | Passed. |

Initial static checks identified unused test imports and test assertion/style issues; corrected before integration. Unit checks passed on the first run. Integration orchestration is exclusive and replays committed migrations only on the marked disposable test schema, preserving development/shadow/demo data.

No browser run: API-only feature with no frontend changes. No new environment variables, dependencies or services. #48 migration is prerequisite. Actual immutable request snapshots and archive confirmation UI remain later M3 work; dependent recurring-rule pausing is required in M5 before recurrence ships. No deployment, CI or production claims.

## Selected review fixes

The user selected all three senior-code-reviewer findings.

1. CSRF tests use correct Origin with missing/invalid proof and a replayed matching CSRF cookie/header pair from another session, asserting denial and unchanged state for create/edit/archive.
2. Edits stop at revision 2147483646 to reserve the final integer revision for archival. An already-exhausted active row returns 409 instead of overflowing. Boundary tests verify unchanged state/audits and idempotent archive.
3. A waiting `requireActiveTemplate` transaction observes complete committed replacement or rejects committed archival; blocking is verified through PostgreSQL lock state.

Post-fix `npm run lint`, `npm run typecheck`, `npm run format:check` and `npm exec --workspace @document-collection/api -- vitest run tests/templates.test.ts` passed (28 focused unit tests). `npm run test:integration` passed 188 tests and rebuilt the API. Reused earlier full unit, frontend build and unchanged Prisma checks. After refining the replay to include the other session's matching CSRF cookie, final lint/typecheck/format checks passed and guarded integration again passed all 188 tests. The senior reviewer confirmed all three fixes satisfactory with no new findings.
