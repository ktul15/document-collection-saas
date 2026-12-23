# Issue #10 validation — M1 clean setup and handoff

## Scope and checkout

On 2026-12-23, cloned the public repository's dev branch into a fresh temporary directory at commit `e82c931c14e92931c73c5da8449883158d3e61c4`. The checkout initially had no `.env`, `.local`, node_modules, generated Prisma client, or application build output. The revised README instructions were exercised against that committed runtime; this issue changes documentation only. Its final PR CI run remains a merge gate after review/approval.

Environment: macOS arm64, existing Node 24.21.0/npm 11.19.0 and existing Postgres.app 18.1 binaries. Prerequisite installations were not repeated. npm ci installed into the empty checkout; browser installation reused the already-installed matching Playwright 1.66.1/Chromium 161 binary cache. This is a clean application/database setup, not a claim of a newly provisioned operating system. Ubuntu native package installation is separately evidenced by CI.

## Commands and observed results

| Commands/checks | Result |
|---|---|
| `git clone --branch dev --single-branch ...`, `git rev-parse HEAD`, Node/npm version checks | Fresh checkout and pinned versions verified. |
| `npm ci` | Clean workspace install and ignored Prisma generation passed; zero audit vulnerabilities. |
| Select installed PostgreSQL 18 directory through PG_BIN; `db:setup`, `db:prepare-tests`, `db:check` | New marked cluster, generated private credentials and restricted test/shadow resources; authenticated readiness passed. Generated development password differed from original checkout, root `.env` mode was 600. |
| `prisma:deploy`, `prisma:status` | Initial committed migration applied to the fresh development database; status current. |
| `format:check`, `lint`, `typecheck`, `npm test`, `build` | Passed: 11 infrastructure + 14 frontend + 39 API + 33 real PostgreSQL tests = 97, plus both production builds. |
| `npm run dev` | Web/direct `/register` route, API live/ready, and Vite API proxy served successfully on documented ports. |
| Synthetic POST through development web proxy | Registration returned 201 with safe user/organization/owner-membership DTO, no password/hash or Set-Cookie; normalized duplicate returned 409. Actual PostgreSQL verification found one linked owner and a verifiable Argon2id hash, no session. |
| `db:restart`, repeat PostgreSQL assertion | Synthetic development registration persisted across cluster restart. |
| `npm run start --workspace @document-collection/api` | Compiled API live/ready; shutdown completed. |
| `npm run worker`, `npm run start:worker` | Both reported worker.idle and completed shutdown; no processing claim. |
| Temporary source/compiled runtime probes from #4 | Safe errors/logging, unavailable/stalled DB behavior, startup config/port failures, graceful shutdown, HTTP shutdown deadline, and worker startup cancellation passed again in the fresh checkout. |
| `npm run test:browser:install`, `npm run test:e2e` | Real Chromium registration smoke passed at measured 375 × 812 using compiled API, production frontend and migrated test PostgreSQL. |
| Repeat development registration query after browser tests | Original synthetic development account remained intact, proving the browser test reset did not erase development data. |

The manual development-proxy check used HTTP requests; actual browser form interaction was covered by the separate real Playwright smoke. No manual UI click result is invented. Commands in table shorthand use the root npm scripts documented in README.

## Isolation, restoration and cleanup

The helpers use fixed port 55432, so parallel project clusters were not attempted. Recorded the original marked cluster's running status, private-file digests, development row counts and migration checksums. After dependencies were installed in the new clone, stopped only the original marked cluster, then initialized and tested the new one with its own checkout marker and newly generated credentials. No environment, dependency, generated client, or database data was copied from the original checkout.

A finally block stopped all temporary application processes and the fresh marked cluster, restarted the originally running cluster, and checked authenticated readiness. Original `.env`, management state/passfiles/verification settings, development row counts and migration checksums were unchanged. The disposable clone and its credentials/data were removed after shutdown. Browser artifacts were not retained. No development reset command was used.

A private temporary log recorded verification; it is not committed or required to reproduce the checks. Public evidence contains only synthetic values and outcomes, not actual generated credentials.

## CI and M1 exit gates

The verified runtime commit has [green dev CI run 51341172702](https://github.com/ktul15/document-collection-saas/actions/runs/51341172702). [Issue #9 evidence](validation-issue-9.md) records native Ubuntu 24.04/PostgreSQL 18.7 installation, migrations, all tests, Chromium and cleanup. This establishes Linux evidence for that runner; it does not substitute for inspecting the new issue #10 PR run after push.

The M1 technical exit condition—build starts and meaningful tests run—is satisfied by the checks above. README, architecture, API/data-model notes, plan/checklist and [M2 handoff](../m2/handoff.md) distinguish implemented registration from future session/tenant/business behavior. Final senior review, user selection, feature commit/PR CI/merge, issue closure and project state are still delivery gates. Close the M1 milestone only after all ten issues are actually closed.

## Limitations and next work

No sessions/login/logout, invitations, clients, tenant authorization, uploads, request workflows, notification processing, recurrence, deployment, production backups/load guarantees or financial-file readiness is claimed. Staff/client pages remain public layout previews. FR-01/session-established onboarding and the full MVP remain incomplete. M2 SMTP/durable delivery [#16](https://github.com/ktul15/document-collection-saas/issues/16) and M4 private storage [#17](https://github.com/ktul15/document-collection-saas/issues/17) remain open. Docker/Compose is deferred. macOS/local and Ubuntu CI are validated; Windows and actual mobile devices are not. Development limiters remain per-process, and hard OS termination cannot guarantee graceful cleanup.
