# Issue #59 — combined M3 exit verification

## Scope

Combine real HTTP template preview/create/edit/archive, request retry/snapshot independence, updates/cancellation, scoped reads/activity/dashboard and fresh access denials. Extend the 375 × 812 Chromium request flow to create/reorder its source template through the UI, preserve snapshots after edit/archive, and deliver real API-created fanout jobs through native SMTP while skipping a newly revoked recipient. Existing invitation/reset SMTP browser acceptance and guarded demo integration checks remain regressions. No production behavior, migration, dependency, environment or service changes.

## Acceptance map

| Requirement | Real-backend coverage |
| --- | --- |
| Combined API lifecycle and isolation | `request-queries.test.ts` M3 exit: two populated similar-name firms, two contacts for different clients, tenant-scoped same-key receipts, preview staleness, immutable snapshots after edit/archive, guessed IDs, read/search/write/activity/aggregate denials, stale/terminal writes and revocation with another usable workspace. |
| Idempotency concurrency/expiry and rollback | `request-creation.test.ts`: identical/conflicting concurrent keys, expired-key reuse/cleanup, trigger-induced request/item/audit/receipt failures and deterministic observed lock waits for client/template archive, membership/session revocation and disabled users. |
| Snapshot constraints and template races | `request-snapshots.test.ts`, `templates.test.ts`, `template-api.test.ts`: composite tenant FKs, immutable ordered copies, replacement/archive contention, revision exhaustion and transactional rollback. |
| Cancellation and stale writes | `request-mutations.test.ts`: update/update, cancel/cancel, update/cancel races, authority rechecks after lock waits, audit rollback and terminal-state denial. |
| Native request mail | `request-notifications.test.ts`: eligibility matrix, queue rollback, one logical job per recipient, generic non-bearer capture, encrypted payload purge; mobile request exit additionally verifies two delivered contacts and one revoked/skipped contact after a lost-response retry. |
| Mobile real frontend | `requests.spec.ts`: UI template create/reorder/edit/archive → preview/create/lost-response retry/reload → snapshot detail, dashboard refresh, due-date edit, cancellation/activity, status filters and client-role access loss. `templates.spec.ts` retains stale edit, search/pagination and archive checks. |
| Invitation/reset regressions | `m2-exit.spec.ts` follows real captured local invitation/reset links into persisted acceptance, login and revoked access; corresponding integration suites retain token/worker races. |
| Guarded demo | `demo-seed.test.ts`: stable synthetic M3 fixtures, counts/snapshots/tenant scope, legacy M2 reset gate, repeat/reset/concurrency and late-audit rollback; infrastructure tests retain target/production/reset guards. |

## Validation

Node v24.21.0 / npm 11.19.0; native PostgreSQL 18 and Mailpit v1.35.1 on macOS arm64.

- `npm run lint`, `npm run typecheck`, `npm run format:check`: passed before database/browser tests.
- `npm run test:unit`: passed (21 infrastructure, 138 web, 202 API tests).
- `npm run build`: passed; existing non-blocking Vite chunk-size warning.
- `npm run prisma:validate`, `npm run prisma:generate`: passed; no persistence changes or migrations added.
- `npm run test:integration`: passed (266 tests across 19 files), including clean/no-op migration replay and populated historical upgrade checks.
- `npm run test:e2e`: passed (12 Chromium cases, 19.4 seconds), including production builds and guarded browser/test-database cleanup.
- `git diff --check` and focused Prettier check after documentation edits: passed.

The marked local PostgreSQL cluster was initially stopped, started for these checks and restored to stopped afterward. `npm run db:prepare-tests` verified dedicated test/shadow resources. Integration/browser runs recreate only the marked disposable test schema and replay committed migrations; no development/demo reset or real demo reseed is performed. Captured mail stays private and owned test sinks are cleaned. No bearer-bearing artifacts are published.

## Review, boundaries and delivery

The senior-code-reviewer reviewed all six files and reported no blocking findings and two P3 suggestions: protect email setup failures with persistence cleanup, and assert both reordered snapshot items after source edit/archive. User fix selection is pending; no review fixes applied. No staging/commit readiness claim. Git/GitHub delivery remains user-owned; no mutations, actual PR CI inspection, merge, push, issue closure or project-card update are claimed.

M4 #17/private storage, full own-client portal, upload/versioning, rejection/replacement, real approval/completion and file isolation remain explicit gates. M5 recurrence/reminders and M6 load/deployment remain deferred. Headless mobile Chromium is not physical-device/screen-reader certification. Native SMTP proves local transport only; at-least-once acceptance/acknowledgment and final-eligibility races remain.

## Modified files

- `apps/api/tests/integration/request-queries.test.ts`: combined HTTP lifecycle and two-tenant/two-client isolation acceptance.
- `apps/api/tests/e2e/requests.spec.ts`: UI-created/reordered/archived template and real native SMTP fanout/eligibility in the mobile request lifecycle.
- `docs/planning/m3/validation-issue-59.md`: acceptance map, actual checks and limitations.
- `docs/planning/m3/handoff.md`: delivered M3 baseline, M4 boundaries and delivery gates.
- `docs/implementation-checklist.md`: current M2/M3 implementation and pending delivery gates.
- `README.md`: combined M3 acceptance commands and handoff links.
