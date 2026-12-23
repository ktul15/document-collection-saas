# Issue #8 validation — repeatable test foundation

Validated locally on macOS arm64 on 2026-12-23 with Node 24.21.0, npm 11.19.0, PostgreSQL 18.1, Playwright 1.66.1 and its Chromium 161.0.8219.4 headless browser. This issue changes testing/orchestration only, not product behavior or schema.

## Automated results

- `npm ci`: clean install and Prisma generation passed; audit reported zero vulnerabilities. `npm run test:browser:install` installed the pinned browser. An attempted smoke before installation finished failed explicitly for a missing executable, without skipping or reporting success; the completed installation resolved it.
- `npm run lint`, `npm run typecheck`, `npm run format:check`, `git diff --check`: passed. Browser orchestration ran `npm run build` successfully for both workspaces with production frontend output.
- `npm test`: 97 tests passed: 11 infrastructure/process-safety tests, 14 frontend tests, 39 API deterministic tests, and 33 real PostgreSQL integration tests. Deterministic and database suites remain distinct internally. The new root command requires PostgreSQL; `npm run test:unit` remains database-independent.
- Ran `npm test` twice consecutively before the final cleanup-hardening check, with both runs passing (then 10 infrastructure tests; the final version adds forced-termination coverage). Each integration run recreated only the marked test schema and verified fresh migration plus unchanged no-op reapplication.
- Ran `npm run test:e2e` twice consecutively, both passing, then reran after final cleanup changes. Each smoke used production builds, dedicated API/frontend ports, real PostgreSQL and a measured 375 × 812 viewport. It checked empty validation/focus, Tab/Enter submission, exact linked persistence, Argon2 verification, no session/cookie, duplicate feedback without extra records, password clearing and horizontal reflow. No endpoint or persistence was mocked.

## Safety and failure checks

Maintained tests cover production/foreign-target rejection, a competing integration runner refusing the held advisory lock without changing migration history, occupied ports, nonzero child exit propagation, interruption, subprocess deadlines, and forced termination of a child that ignores SIGTERM. Fixture cleanup verifies actual database/login identity before writes.

Temporary probes additionally verified:

- An occupied browser API port caused a failed run without disturbing the existing listener.
- SIGTERM during a real migration subprocess caused a failed browser run; a subsequent guarded lifecycle acquired the same lock successfully.
- Stopped only the marked project PostgreSQL cluster through its lifecycle helper: both integration and browser commands failed with PostgreSQL unavailable. Restarted the same cluster in `finally` and compared development row counts/migration checksums before and after; unchanged.
- Test fixture counts were empty, and development row counts/migration checksums were unchanged across occupied-port/interruption probes.

The runner holds the shared lock until child groups stop and test data cleanup finishes. It aborts children when the controlling database connection fails. Migration and test subprocesses have deadlines; SIGTERM has a bounded SIGKILL fallback. Known database URLs/passwords are redacted from captured output. Browser trace/video/screenshots/HTML reporting are disabled; wrapper cleanup removes generated error-context output after its own locked run. Output-directory symlinks are refused. A rejected overlapping runner does not remove another run's artifacts.

## Limits and handoff

These results validate one macOS native PostgreSQL environment and headless Chromium, not Linux CI, Windows, real mobile hardware, all browser engines, or screen-reader certification. The POSIX process-group runner needs a separate Windows implementation. CI database provisioning remains #9; full authenticated owner/client lifecycle E2E remains M6. Owner registration still creates no session, so full FR-01 onboarding remains incomplete.

No development reset, schema migration, external deployment, real credentials or client documents were introduced. Hard OS termination/power loss cannot guarantee cleanup; the next guarded run reconstructs the disposable test schema. Current local wrappers deliberately support the marked local target only; CI target provisioning must preserve equivalent safeguards when implemented. See [the test guide](../../testing/README.md) for commands and cleanup boundaries. Senior review/user selection must precede staging and committing.
