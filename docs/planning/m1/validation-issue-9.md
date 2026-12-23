# Issue #9 validation — baseline CI

## Current status

Workflow implementation and local verification are complete; senior review/user selection and actual GitHub Actions execution are still required. No remote success is claimed. Issue #9 must remain open until the reviewed branch is pushed, its PR triggers CI, and the actual run's stages/conclusion are inspected. Record the run URL, runner image and PostgreSQL maintenance version in PR/issue completion evidence before merge.

## Workflow design

The workflow covers PRs to dev/main, pushes to those branches, and workflow_dispatch without path filtering. It uses ubuntu-24.04, Node 24.21.0 from .nvmrc, npm 11.19.0, and full-SHA official checkout/setup-node pins (v7.0.1/v7.2.0 resolved through GitHub API). The token has contents:read only; checkout credentials are not persisted. Concurrency cancels superseded runs and the job deadline is 20 minutes.

Native PostgreSQL 18 server/client packages are installed from the runner's configured apt repositories. Existing helpers create the marked private cluster, disposable credentials, restricted test/shadow resources, and explicit migration lifecycle. No Docker, repository secrets, live database, application change or schema migration is required. A final always step attempts marked-cluster shutdown. Browser smoke runs in CI with pinned Chromium and Linux dependencies; no browser/database artifacts are uploaded.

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

## Pending remote checks and limitations

Actual Ubuntu apt package availability, runner-native PostgreSQL initialization, Linux browser dependencies, toolchain download/cache behavior and the PR trigger are unverified until the first run. The configured Ubuntu runner inventory lists PostgreSQL's apt repository, but this is evidence for the provisioning approach, not proof of execution. If any stage fails, inspect sanitized logs, fix/review the affected files, and rerun before merging. Named steps have no continue-on-error; missing prerequisites, migration/test/build failures fail the job.

No branch protection, deployment, production credentials or full authenticated lifecycle is configured. Maintenance versions of runner packages can change while PostgreSQL major 18 remains required. Cancellation/hard termination may prevent graceful shutdown, but the VM and checkout are disposable. See [CI guide](../../ci/README.md) for permissions, stages and cleanup boundaries.
