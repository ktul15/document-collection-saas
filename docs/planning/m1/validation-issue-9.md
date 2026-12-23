# Issue #9 validation — baseline CI

## Current status

Local validation and [actual PR CI run 51336676185](https://github.com/ktul15/document-collection-saas/actions/runs/51336676185) passed. The successful run tested feature commit 1d4f7ba on Ubuntu 24.04 runner image 20261129.29.1 with PostgreSQL 18.7 (Ubuntu 18.7-1.pgdg24.04+5), pinned Node/npm and real Chromium. Final evidence documentation is awaiting review/merge; issue #9 closes only after dev is pushed and its project state updated.

## Workflow design

The workflow covers PRs to dev/main, pushes to those branches, and workflow_dispatch without path filtering. It uses ubuntu-24.04, Node 24.21.0 from .nvmrc, npm 11.19.0, and full-SHA official checkout/setup-node pins (v7.0.1/v7.2.0 resolved through GitHub API). The token has contents:read only; checkout credentials are not persisted. Concurrency cancels superseded runs and the job deadline is 20 minutes.

Native PostgreSQL 18 server/client packages are installed after explicit official PGDG repository configuration and signing-key fingerprint verification. Existing helpers create the marked private cluster, disposable credentials, restricted test/shadow resources, and explicit migration lifecycle. No Docker, repository secrets, live database, application change or schema migration is required. A final always step attempts marked-cluster shutdown. Browser smoke runs in CI with pinned Chromium and Linux dependencies; no browser/database artifacts are uploaded.

## Local checks — 2026-12-23

Validated on macOS arm64 with Node 24.21.0, npm 11.19.0 and PostgreSQL 18.1:

- actionlint 1.7.12, installed from its pinned official Go module, accepted `.github/workflows/ci.yml`. ShellCheck was unavailable and explicitly disabled for this local actionlint invocation; no ShellCheck result is claimed.
- `npm ci`: clean install and postinstall Prisma generation passed; audit reported zero vulnerabilities.
- `npm run prisma:validate`, `npm run db:check`, `npm run prisma:deploy`, and `npm run prisma:status`: passed; local development migration deployment was a no-op. No development reset occurred.
- `npm run lint`, `npm run typecheck`, `npm run build`, `npm run format:check`, and `git diff --check`: passed.
- `npm test`: 97 tests passed (11 infrastructure, 14 frontend, 39 API, 33 real PostgreSQL integration). Fresh test migrations and no-op reapplication passed.
- `npm run test:e2e`: real Chromium registration smoke passed at 375 × 812 with compiled API, production frontend and actual PostgreSQL. Test servers and fixtures were cleaned up.
- `npm run test:browser:install -- --with-deps --dry-run`: argument forwarding/CLI parsing passed on macOS; this does not validate Linux apt browser dependencies. A concurrent attempt during npm ci briefly lacked the CLI; retry after installation passed.
- GitHub API confirmed Actions is enabled and official actions are allowed. Repository default branch is main; manual dispatch availability depends on the workflow reaching that default branch. Initial verification will use the PR trigger against dev.

## Remote verification and limitations

The successful run verified the PR trigger, explicit PGDG key/source configuration, native PostgreSQL initialization and restricted resources, lockfile install/client generation, schema validation/migrations, formatting, lint, typecheck, deterministic tests (11 infrastructure + 14 frontend + 39 API), real PostgreSQL integration (33), production builds, Linux Chromium dependencies, the real registration smoke (1), and marked-cluster shutdown. Every named stage completed successfully; no migration/test stage was skipped.

The first run demonstrated that a general inventory listing did not imply PGDG was configured on the actual runner; the workflow now configures it explicitly. The failed run and successful correction establish that package failure propagates rather than producing a misleading green result. Named steps have no continue-on-error; missing prerequisites and migration/test/build failures fail the job. Future PR runs still require inspection; this run is not a guarantee against later package/network or runner-image changes.

No branch protection, deployment, production credentials or full authenticated lifecycle is configured. Maintenance versions of runner packages can change while PostgreSQL major 18 remains required. Cancellation/hard termination may prevent graceful shutdown, but the VM and checkout are disposable. See [CI guide](../../ci/README.md) for permissions, stages and cleanup boundaries.

## First remote run — provisioning failure

[Run 51336097087](https://github.com/ktul15/document-collection-saas/actions/runs/51336097087) was triggered by PR #25 against dev at feature commit 83ea4e7. Checkout, pinned Node/npm, clean lockfile installation and Prisma generation passed. Native installation failed because this Ubuntu runner had no PGDG apt source: `Unable to locate package postgresql-18` / `postgresql-client-18`. Downstream checks were skipped, the unconditional cleanup step completed, and the job correctly failed. No passing remote migration/test/browser result is claimed.

The fix explicitly installs the official PGDG key after matching the documented fingerprint, adds a signed-by-scoped noble-pgdg source, then installs the required major-18 packages. The user-approved fix was committed as 1d4f7ba after follow-up review found no issues; the successful run linked above verified the corrected provisioning and all remaining stages.
