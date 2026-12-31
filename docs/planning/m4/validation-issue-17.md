# Issue #17 — private storage foundation

Implemented on `feature/17-private-development-object-storage`, based on remote `dev` `ac1446f` (read-only verification). No Git/GitHub mutations performed. User owns issue/project updates, staging, commits, pushes, PRs, actual CI inspection and merges.

## Scope and decisions

Native checksum-pinned MinIO with fixed loopback development/test/demo lanes, private generated credentials, checkout ownership, guarded separate reset, foreground shutdown and repeatable private bucket initialization. Server-only opt-in validated configuration and an explicit S3 adapter supply bounded immutable uploads, streaming downloads, safe failures and eligible cleanup deletion hooks. No migration, file route, browser change or database mutation is introduced. Subsequent #60/#62–#64/#70 retain submission persistence, application authorization, signature validation and durable reconciliation/acceptance responsibilities.

## Actual validation

- `git status --short --branch`, `git rev-list --left-right --count origin/dev...HEAD`, `git ls-remote origin refs/heads/dev`: clean prepared feature branch, no divergence, remote dev matches baseline.
- `npm install --workspace @document-collection/api --save-exact @aws-sdk/client-s3@3.1200.0 @smithy/node-http-handler@4.14.3`: succeeded; npm reported zero vulnerabilities.
- `npm run storage:install`: downloaded the official pinned macOS arm64 release and verified its committed SHA-256; succeeded.
- `npm run lint`, `npm run typecheck`, `npm run format:check`, `npm run build`: final run passed after all implementation/test changes. Build emits the existing web bundle-size warning.
- `npm run test:unit`: passed with required local socket/process permissions: 21 infrastructure, 138 web and 216 API tests. Initial restricted run failed existing socket/process-inspection tests; rerun with the required permissions passed. Later adapter cancellation/conflict handling changes are checked by focused/native suites and static checks rather than repeating unrelated suites.
- `npm exec --workspace @document-collection/api -- vitest run tests/storage.test.ts tests/config.test.ts`: final focused run passed, 38 tests (including the added production-HTTP refusal case).
- `npm run test:storage`: first native run exposed delayed rejection of an invalid stream. Cancellation was corrected; rerun passed all three original native tests in 2.10 seconds. Final run passed all four native tests in 2.39 seconds, including stalled upload/download deadline checks.

Database integration, Prisma checks and Chromium were not run: no schema, SQL, database-access, HTTP routes or UI behavior changes. Native storage tests do not use or reset PostgreSQL. Test/demo storage metadata and unique synthetic test objects only; test objects are removed and owned service stopped. No development data reset, remote provider, external deployment, Linux execution or actual PR CI result is claimed. Configuration remains disabled by default; root `.env` is preserved. Historical native MinIO is restricted to local synthetic use; production security/provisioning and scoped service credentials require separate work.

## Mandatory review

The senior-code-reviewer reviewed all 18 original changed/new files and reported five findings. The user selected **all five** for correction:

1. P1 start/reset race: both now acquire the same lane lock, held throughout startup/service lifetime or reset. Isolated fixtures verify both commands refuse an owned lock, preserve objects and release only their own acquired locks; native MinIO verifies live-service reset exclusion.
2. P2 shutdown deadline: the signal handler invokes an idempotent lifecycle stop that starts the escalation timer immediately. An actual child that ignores SIGTERM is forcibly terminated; repeated requests share one shutdown promise.
3. P2 guard coverage: nine new isolated infrastructure tests exercise exact confirmation with valid metadata, foreign/missing ownership, managed/descendant/dangling symlinks, occupied-port preservation, lock exclusion, production refusal, shutdown, safe diagnostics and a successful exactly confirmed reset limited to temporary fixture data.
4. P3 config assertions: an otherwise-valid runtime baseline now proves enabled storage integration and asserts each specific storage field on rejection.
5. P3 diagnostics: CLI errors report allowlisted safe reason codes for actionable causes, without arbitrary messages, credentials or SDK errors.

Post-fix validation: `npm run lint`, `npm run typecheck`, `npm run format:check` passed; after the final added fixture test/declaration, focused ESLint/Prettier and root typecheck also passed. `git diff --check` passed. `npm exec --workspace @document-collection/api -- vitest run tests/storage.test.ts tests/config.test.ts` passed **39 tests**. `npm run test:infra` passed **30 tests** (including all nine new regressions); `npm run test:storage` passed **4 native tests** in 2.30 seconds. Prior successful web/unit/build results above are reused: post-review changes affect infrastructure tooling, declarations, tests, scripts and documentation rather than application build inputs. No PostgreSQL or existing development storage was reset.

Senior reviewer recheck confirmed all five selected fixes and reviewed all 19 changed/new files. The user also selected the newly reported P2 fixture-port isolation finding. The management factory now accepts a trusted injected port probe for temporary fixtures; default CLI construction still probes fixed lane ports. Successful fixture resets probe ephemeral ports, and the occupied-port test owns its own ephemeral listener.

After this correction, focused ESLint/Prettier, `npm run typecheck` and `git diff --check` passed. A `node --input-type=module` regression harness held development ports **19000 and 19001 occupied** while running `npm run test:infra`: **all 30 tests passed**; the harness closed only listeners it created. `npm run test:storage` passed all **4 native tests** in 2.89 seconds using the CLI's unchanged default probe. Unchanged application checks above were reused. Final senior reviewer recheck confirmed the fixture-port fix with **no new findings or suggestions**. All six selected findings are resolved, and review of all **19 changed/new files** is complete. Git/GitHub delivery remains user-owned.

## Modified files

- `.env.example` — safe opt-in storage reference settings.
- `README.md` — native setup, service lifecycle and verification entry points.
- `apps/api/package.json` — pinned S3 SDK/HTTP handler dependencies.
- `apps/api/src/config/environment.ts` — shared API/worker storage configuration validation.
- `apps/api/src/config/storage.ts` — enabled/disabled storage contract and bounded settings.
- `apps/api/src/infrastructure/storage/object-storage.ts` — private conditional streaming adapter, deadlines and safe errors.
- `apps/api/tests/storage.test.ts` — deterministic configuration and adapter-boundary checks.
- `apps/api/tests/storage-native.test.ts` — real private persistence, streaming, deadline and live-lock checks.
- `apps/api/tsconfig.json` — include the dedicated storage test configuration.
- `apps/api/vitest.config.ts` — exclude native service tests from default unit runs.
- `apps/api/vitest.storage.config.ts` — explicit native storage test suite.
- `docs/api.md` — enabled storage startup contract and unchanged readiness boundary.
- `docs/development/storage.md` — setup, credentials, isolated lanes, reset, adapter and failure contracts.
- `docs/planning/m4/validation-issue-17.md` — actual checks, review corrections, limitations and file inventory.
- `infra/storage/local-storage.js` — checksum-pinned native service management, private initialization, shared locks, shutdown and safe diagnostics.
- `infra/storage/local-storage.d.ts` — typed management/lifecycle interfaces.
- `infra/storage/local-storage.test.js` — isolated destructive-guard, locking, shutdown and diagnostics regressions.
- `package.json` — storage commands, native test command and default infrastructure test discovery.
- `package-lock.json` — reproducible pinned S3 dependencies.
