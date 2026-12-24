# Issue #16 validation — durable local email foundation

Date: 2026-12-24. Branch: `feature/16-durable-email-delivery`, created from current origin/dev. Issue/project card is In Progress. Pre-commit evidence snapshot: the user approved all six senior-review items, all fixes/regressions and final local checks passed, and a second senior review of all 41 files found no remaining findings. No feature merge, issue closure, project Done status or PR CI success is claimed.

## Delivered behavior and boundaries

Native loopback Mailpit v1.35.1 lifecycle, separate tenant/account PostgreSQL job lanes, minimal reset-token reference table, transaction-only idempotent enqueue, authenticated encrypted payloads, token-guarded leases/claims, bounded retry/recovery/expiry purge, safe local status and graceful worker shutdown are implemented. Mail is synthetic and captured locally; no external provider or financial documents are involved.

Real invitation issuance/acceptance/revocation and reset endpoints remain #33/#34, including their real eligibility producers/races. The default worker has no permissive handlers; unsupported events fail closed. Account jobs have no organization dependency. Email stays disabled by default; root `.env` credentials/settings were preserved. The migration was applied only through guarded disposable test replay during this implementation; the new development migration remains an explicit deployment step.

## Environment and checks

macOS arm64, Node 24.21.0/npm 11.19.0, native PostgreSQL 18.1 and verified Mailpit v1.35.1 darwin-arm64. The marked project database was initially stopped and started with `npm run db:start`; development was not reset. `npm run db:prepare-tests` prepared only marked test/shadow resources. `npm run prisma:new -- durable_email` created the additive draft without applying it to development. Generated Prisma source remains ignored.

| Command/check | Result |
|---|---|
| `npm install --workspace @document-collection/api --save-exact nodemailer@11.1.0` and dev types `@types/nodemailer@8.0.2` | Passed; root lockfile updated; install audit reported zero vulnerabilities. |
| Native Mailpit published SHA-256 verification and local install | Darwin-arm64 archive matched `b4a10f859ceaef30f19aa320571a4ea0c885d127e67dcede2bb4da66dd15443a`; version pinned at v1.35.1. |
| `npm run email:install` | Final documented installer retry passed, including release download, pinned checksum and binary extraction. Earlier attempts timed out; no installer code defect was attributed to those network failures. |
| `npm run email:start`, `email:status`, `email:stop` | Passed; project-owned loopback service, readiness and graceful stop. Integration also exercises idempotent start and sink restart persistence. |
| `npm run prisma:format`, `prisma:generate`, `prisma:validate` | Passed. No generated source staged or edited. |
| `npm run lint` | Passed, zero warnings. |
| `npm run typecheck` | Passed both workspaces. |
| `npm run format:check` | Passed matched source/config/README files; planning/docs are excluded by repository policy. |
| `npm test` | Passed 15 Node infrastructure tests, 21 web tests, 108 deterministic API tests, and then 114 integration tests at that point. |
| Final `npm run test:integration` after disabled-worker/sink-restart additions | Passed 115 real PostgreSQL/native SMTP tests across nine files. Builds API first; no skipped tests. |
| `npm run build` | Passed web Vite production build and compiled API/worker. |
| `npm run test:browser:install` and `npm run test:e2e` | Passed pinned browser installation and one mobile Chromium real registration/session smoke. |
| Migration upgrade lifecycle | Passed clean replay, no-op redeploy, populated M1, populated pre-audit client/contact, and populated pre-queue identity/audit upgrades in the exclusively locked marked test schema. |
| `node infra/email/local-email.js stop-tests`, `npm run db:check` and pinned binary version | Passed; no owned test sinks remained, marked development SQL/readiness passed and binary reported v1.35.1. |
| Primary README/email/plan/validation Markdown fence and local-link checks | Passed. |
| `git diff --check` | Passed. Nothing staged. |
| `/tmp/document-collection-actionlint/actionlint -shellcheck= .github/workflows/ci.yml` | Passed with verified actionlint v1.7.12; optional shellcheck is unavailable/disabled. |
| Actual Ubuntu PR CI | Pending review/commit/push/PR; local success is not Linux run evidence. |

The first integration run exposed timestamp conversion under PostgreSQL's Asia/Kolkata timezone. Inspection confirmed the pinned Prisma pg adapter serializes Date parameters without offsets and normalizes returned timestamptz offsets to UTC without converting the wall time. Runtime pool connections now explicitly use UTC; a real round-trip/current-time assertion and all auth/client suites pass. No historical timestamp repair is attempted.

Initial local Mailpit version probes used unsupported flags; corrected to `mailpit version --no-release-check` for the pinned binary. A standalone YAML-parser probe found no installed `yaml` package; no dependency was added for it. Prettier's workflow parse passed; the workflow also passed actionlint v1.7.12 (shellcheck disabled because that optional tool is unavailable). These intermediate failures are resolved diagnostics, not successful checks.

## Focused acceptance evidence

- Concurrent duplicate enqueue returns one persisted row; conflicting content is rejected, including after payload purge. Source/audit/job transaction rollback leaves no partial records. Account source/user composite FKs and state/attempt/claim/payload checks reject invalid writes.
- Independent database pools cannot share a valid claim. A deliberately held row lock is skipped without waiting; stale claim tokens cannot acknowledge/retry/skip or erase reclaimed work.
- Transient failures back off, permanent/exhausted failures terminate, expired pending/leased jobs purge payloads, maintenance batches stop at 100, future work is untouched, and lane preference alternates.
- Native SMTP captures actual recipient/template/fragment links; both job lanes survive a pool restart. Source and compiled worker entry points deliver and shut down on SIGTERM. Disabled worker starts without keys and leaves existing jobs unclaimed.
- A simulated crash after SMTP acceptance and before acknowledgment produces two captured messages but one logical task on recovery. This is evidence of the documented at-least-once duplicate window.
- Missing retained keys block work before claim; ciphertext/context tampering fails closed. Status/log sentinel checks show no raw recipient/bearer leakage; terminal ciphertext is NULL.
- Account eligibility fixtures cover zero/multiple/revoked memberships, one job per issuance and consumed/revoked/disabled state. Tenant fixture hooks deny archived clients/revoked recipients. Actual invitation/reset producers remain separate gates.
- Local sink lifecycle refuses unmarked/foreign/symlink paths and occupied listeners; test child environments remove inherited email/SMTP keys before browser/build processes. Native fixtures use private state and isolated loopback ports 11025/18025 and clean owned mail afterward.

## Remaining delivery gates and limitations

At this pre-commit snapshot, all six selected fixes and repeat senior review are complete. Feature commit/PR, actual Ubuntu CI, dev merge/push, issue closure and project Done status remain; final delivery evidence will be attached to the PR/issue and completion summary. No staging/commit was performed. `docs/study-guide.md` is unrelated and untouched.

Remote SMTP/TLS/auth provider configuration, real invitation/reset UIs/producers, new-request/rejection/reminder scheduling, historical timestamp correction, deletion/retention of terminal deduplication rows and production operational guarantees are excluded. Payload decryption keys must remain available until live work finishes/expires. Sending occurs outside transactions, so revocation after final eligibility and crash after SMTP acceptance remain documented races. Native downloads require GitHub network access. Earlier download attempts timed out; the final documented installer retry passed. Actual Ubuntu CI remains a separate gate.

## Modified files
- `.env.example` — Opt-in loopback SMTP, private key placeholders and bounded worker settings.
- `.github/workflows/ci.yml` — Pinned native sink install and owned test-sink cleanup around integration.
- `README.md` — Delivered queue/setup boundaries, prerequisites and worker commands.
- `apps/api/package.json` — Pinned SMTP transport and type declarations.
- `apps/api/prisma/migrations/20261224145152_durable_email/migration.sql` — Additive reviewed tables, FKs, state checks and partial work indexes.
- `apps/api/prisma/schema.prisma` — Tenant/account job models, reset-token anchor and relations.
- `apps/api/src/config/email.ts` — Strict opt-in SMTP/keyring and worker limits.
- `apps/api/src/config/environment.ts` — Email config composition and shutdown/send deadline validation.
- `apps/api/src/infrastructure/database/connection.ts` — Explicit UTC runtime pool for correct Prisma timestamp conversion.
- `apps/api/src/modules/notifications/payload.ts` — Validated authenticated encrypted envelopes and safe error vocabulary.
- `apps/api/src/modules/notifications/runner.ts` — Typed eligibility hooks, fair polling, bounded retries and graceful stop.
- `apps/api/src/modules/notifications/smtp.ts` — Local SMTP adapter, fixed text links and bounded abortable transport.
- `apps/api/src/modules/notifications/status.ts` — Local aggregate-only queue reporting command.
- `apps/api/src/modules/notifications/store.ts` — Transaction-only enqueue/deduplication, claims/fencing/recovery, safe status and key coverage.
- `apps/api/src/runtime/logger.ts` — Allowlisted delivery operational events.
- `apps/api/src/worker/index.ts` — Queue startup/key validation and shutdown integration; explicit disabled mode.
- `apps/api/tests/integration/identity.test.ts` — Updated exact table inventory.
- `apps/api/tests/integration/notifications.test.ts` — Real schema, concurrent queue, native capture and worker lifecycle acceptance.
- `apps/api/tests/notifications.test.ts` — Deterministic configuration/envelope/retry/redaction/stalled-SMTP tests.
- `apps/api/tests/support/postgres.ts` — Delete job/token rows before referenced identity rows.
- `apps/api/tests/support/worker-process.ts` — Bounded source/compiled worker subprocess and signal fixture.
- `docs/api.md` — Queue availability, worker behavior and producer API handoff.
- `docs/architecture.md` — Delivered queue boundaries and UTC/runtime guarantees.
- `docs/ci/README.md` — Native sink provisioning, isolation and cleanup stage.
- `docs/data-model.md` — Queue/reset-token relationships and SQL integrity invariants.
- `docs/development/email.md` — Install/lifecycle/configuration/keys/producer/worker/operations guide.
- `docs/development/prisma.md` — Queue migration and UTC connection rationale.
- `docs/implementation-checklist.md` — Implemented foundation and outstanding delivery/producer gates.
- `docs/planning/m2/handoff.md` — Invitation/reset producer and handler integration handoff.
- `docs/planning/m2/issue-16-implementation-plan.md` — Previously prepared detailed implementation plan.
- `docs/planning/m2/validation-issue-16.md` — Exact checks, acceptance evidence, limitations and complete file inventory.
- `docs/testing/README.md` — Native SMTP prerequisites and guarded acceptance coverage.
- `infra/email/local-email.d.ts` — Typed sink helper interface for API test fixtures.
- `infra/email/local-email.js` — Checksummed install, private marked sink lifecycle and safe cleanup.
- `infra/email/local-email.test.js` — Lifecycle path/ownership/port refusal tests.
- `infra/postgres/browser-tests.js` — Explicitly disable email in isolated browser API configuration.
- `infra/postgres/prisma.js` — Pre-queue upgrade proof and expanded guarded cleanup inventory.
- `infra/postgres/test-processes.js` — Remove inherited email/SMTP settings and redact explicitly injected key JSON.
- `infra/postgres/test-processes.test.js` — Email child-environment and key-redaction regression.
- `package-lock.json` — Root lockfile for the pinned SMTP dependencies.
- `package.json` — Native email/status commands and API build before integration.

## Mandatory senior review — user selected all six items

The senior-code-reviewer inspected all 41 listed issue files and excluded the unrelated study guide. The user replied “apply all”; all six fixes/regressions are now implemented. Nothing is staged. Original findings:

1. P1: SMTP timeout/abort/plain transport close leaves busy Nodemailer pooled sockets active; use forced cancellation and a post-DATA activity regression.
2. P2: SMTP readiness never settles on EOF before greeting; reject independently on timeout/end/close with single-settlement cleanup.
3. P2: Startup key coverage includes already-expired jobs, blocking documented key retirement before expiry cleanup; exclude expired work or safely expire first.
4. P2: A missing decryption key first observed after startup is treated as queue unavailability and can consume claims until payload purge; stop claims as a configuration failure and preserve recoverability.
5. P2: Concurrent native lifecycle commands can overwrite the surviving process ownership marker; serialize mutations with a project-owned exclusive lock.
6. Optional P3: Expand native lifecycle tests for mismatched live PID, running cleanup, descendant/dangling symlinks and inherited relay/forward settings.

The installer timeout was not attributed to a demonstrated implementation bug. User selection was obtained before applying the findings. Final verification and repeat senior review passed before staging/commit under AGENTS.md. #16 remains incomplete until the delivery gates pass.

## Approved review remediation

1. Nodemailer forced pool close with zero socket-close grace and disabled internal requeue; new post-DATA reply-trickle tests assert actual peer socket closure on deadline, AbortSignal and transport close.
2. Readiness explicitly rejects EOF/end/close and rejects from its own timeout, with single-settlement cleanup; regression tests exercise all three failure modes.
3. Required-key coverage filters out expired work; a real source-worker restart removes expired tenant/account payloads without the retired key.
4. Every poll preflights keys; missing key material latches a fatal configuration failure, stops claims and triggers failure shutdown. Claim-time decryption validates the raced job inside its transaction, preserving both attempt budget and ciphertext on rollback. A new-key enqueue after process startup tests failure exit and corrected delivery.
5. Native start/stop/cleanup use an exclusive owner-checked sibling lock; competing starts run in two independent Node processes and preserve one usable owner.
6. Safety regressions cover mismatched live PID, cleanup while running, dangling/descendant symlinks and inherited relay/forward/webhook settings.

Post-fix `npm run test:unit`: passed 17 infrastructure, 21 web and 111 API tests. Post-fix `npm run test:integration`: passed 119 real PostgreSQL/native SMTP tests across nine files, including all new key/lifecycle regressions. `npm run typecheck` and `npm run lint` pass. Post-fix `npm run test:e2e` passed its production builds and one real mobile Chromium registration/session smoke. `npm run format:check` and `git diff --check` pass. Final documented `npm run email:install` retry passed. Repeat senior review of all 41 issue files passed with no incomplete remediation, new actionable findings or additional suggestions.

## First actual PR CI run and test-harness correction

[PR #47](https://github.com/ktul15/document-collection-saas/pull/47), first feature commit `8904a25`, ran [Ubuntu CI 51641691702](https://github.com/ktul15/document-collection-saas/actions/runs/51641691702). Install, migrations, formatting/lint/types, deterministic tests and native Mailpit install passed. Real integration passed 118/119 tests; the post-start missing-key worker fixture failed its expected exit assertion.

The helper sent SIGTERM even for a worker already shutting itself down with the expected failure code. On Linux, the signal could arrive after shutdown detached its handlers and replace natural exit 1 with signal termination. The helper now waits for natural bounded exit on expected failure paths; successful workers still receive SIGTERM to test graceful signal handling. No runtime queue behavior changed. This completes the approved item-4 key-rollout regression rather than weakening its exit-code assertion. Local revalidation and repeat review are recorded before the follow-up commit; the next actual PR run must pass before merge.
