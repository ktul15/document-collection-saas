# Baseline CI

The [CI workflow](../../.github/workflows/ci.yml) runs on pull requests targeting `dev`/`main`, pushes to those branches, and manual dispatch. There are no path filters, so documentation-only PRs also receive checks. A single job gives stages clear names and runs database consumers sequentially. Superseded runs for the same PR/ref are cancelled; the job has a 20-minute deadline.

## Toolchain and native PostgreSQL

The explicit runner is `ubuntu-24.04`. Node comes from `.nvmrc` (24.21.0); npm is installed and checked as 11.19.0. Official checkout/setup-node actions are pinned to full commit SHAs with release comments. Setup-node caches npm downloads keyed by the root lockfile; node_modules, databases and generated credentials are not cached. `npm ci` generates the ignored Prisma client through postinstall, and CI verifies the output exists.

The workflow explicitly configures the [official PostgreSQL apt repository](https://www.postgresql.org/download/linux/ubuntu/) for Ubuntu noble, verifies its downloaded signing key against fingerprint `B97B0AFCAA1A47F044F244A07FCC7D46ACCC4CF8`, and scopes trust using signed-by. It then installs `postgresql-18` and `postgresql-client-18` and sets PG_BIN to `/usr/lib/postgresql/18/bin`. The first Actions run proved the repository was absent from the supplied runner; provisioning no longer assumes it exists. Major 18 is fixed; the maintenance version follows the available signed packages and is printed in the log. The existing helper refuses mismatched binaries.

CI initializes a new marked cluster under the disposable checkout as the normal runner user, listening only on `127.0.0.1:55432`. It generates its own administrator/development credentials and provisions restricted test/shadow resources through the same local commands. No Docker, Compose, live database, or repository/environment secrets are needed. Package installation may provision a distribution-default instance; tests never use it. Only the marked project cluster is managed by repository helpers.

Generated passwords and URLs are registered with GitHub log masking after provisioning. Helpers already avoid printing them or raw credential-bearing SQL errors. Never print `.env`, management state, passfiles or private logs; none are uploaded as artifacts. An unconditional final step attempts to stop the marked cluster if state exists. Cancellation/hard runner termination may prevent cleanup; GitHub disposes the VM, and no persistent service is used.

## Named stages and failures

1. Checkout, pinned toolchain, lockfile install/client generation.
2. Native PostgreSQL tools, marked cluster and verification resources.
3. Prisma validation, explicit committed migration deployment and status.
4. Formatting, lint and strict typecheck.
5. Deterministic tests, then real PostgreSQL integration with fresh/repeat migration checks.
6. Production builds.
7. Pinned Chromium plus Linux dependencies, then actual registration smoke against dedicated test servers and real PostgreSQL.
8. Marked cluster shutdown, even after failed checks.

No stage uses continue-on-error. Migration/test/build failures fail the job; missing PostgreSQL/browser prerequisites do not count as skipped success. Browser smoke rebuilds as part of its existing standalone contract; the separate build stage keeps production-build failures visible. Browser artifacts remain disabled/cleaned as documented in [the test guide](../testing/README.md).

## Permissions and verification

GITHUB_TOKEN is restricted to `contents: read`; checkout does not persist credentials. There is no deployment, write permission, privileged pull_request_target event, workflow_run chain, or secret-backed service. Fork PR execution may still require GitHub's normal maintainer approval. GitHub exposes workflow_dispatch only after the workflow exists on the default branch (currently main); the first implementation run uses a PR targeting dev. Branch protections/required-check policy are not changed by this issue.

Validate with actionlint, then run the documented local checks. Local macOS success does not prove Linux provisioning. After the reviewed implementation is committed/pushed and a PR opened, inspect the actual Actions run, fix any runner-specific failures, and record the run URL/conclusion in issue/PR evidence before merging. The [issue #9 validation record](../planning/m1/validation-issue-9.md) records local checks and the [successful Ubuntu run](https://github.com/ktul15/document-collection-saas/actions/runs/51336676185) with PostgreSQL 18.7, all 97 tests and Chromium smoke.

No product/schema changes are included. Full authenticated onboarding and broader lifecycle E2E remain later milestones.

## Native email acceptance — issue #16

Before real PostgreSQL integration, CI runs `npm run email:install` to download Mailpit v1.35.1 linux-amd64 and verify the committed SHA-256. Integration now builds the API and captures synthetic SMTP using isolated loopback ports 11025/18025, with source/compiled worker delivery and graceful stop checks. It uses ephemeral payload keys and the same exclusive marked test DB. No external provider, secrets, Docker or mail artifacts are used. An always-run step attempts `node infra/email/local-email.js stop-tests` before PostgreSQL shutdown; ownership guards prevent stopping unrelated processes. Actual feature PR CI remains a required pre-merge gate.
