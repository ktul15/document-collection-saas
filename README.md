# Document Collection SaaS

A multi-tenant document collection and review application for small bookkeeping and accounting firms.

**Status:** Responsive web shell and isolated native PostgreSQL setup are available. Issue #4 adds configuration, database-aware health endpoints, safe API errors/logging, and an idle worker entry point. Issue #5 adds identity/tenancy schema, reviewed Prisma migrations, and guarded PostgreSQL tests. Issue #6 adds transactional owner registration without session issuance. Issue #7 adds a responsive owner-registration form and public/layout-preview routes. Issue #8 adds repeatable PostgreSQL testing and an automated Chromium registration smoke. Issue #9 adds baseline GitHub Actions checks, verified on Ubuntu 24.04 with native PostgreSQL and Chromium. Login/logout, business workflows, and job processing remain unimplemented.

## Requirements and setup

Use **Node 24.21.0** (`.nvmrc`), **npm 11.19.0** (`packageManager`), and native PostgreSQL 18 tools as described in the [local database guide](docs/development/local-postgresql.md). Other Node majors are intentionally unsupported until verified. With nvm and the PostgreSQL tools available:

```sh
nvm install
nvm use
npm install --global npm@11.19.0
npm ci
npm run db:setup
npm run db:prepare-tests
npm run prisma:deploy
npm run dev
```

The root command runs both applications and terminates the companion process if either exits. Vite reloads frontend edits; restart the command after API edits. The API runner deliberately exits on startup errors so the root command can fail promptly. Press Ctrl+C to stop both. Ports are fixed during scaffolding: a port conflict fails startup instead of silently selecting another port.

- Web: <http://127.0.0.1:5173> — a development placeholder page.
- API: <http://127.0.0.1:3001/api/v1/health/live> — process liveness; `/api/v1/health/ready` checks PostgreSQL. Business routes, including `/api/v1/auth/register`, still return safe JSON 404 errors.

API and worker entry points read the root `.env`; explicit process variables take precedence. `db:setup` creates ignored local credentials if `.env` is absent and preserves existing files. Invalid required configuration fails startup. With valid config but PostgreSQL unavailable, the API stays live and returns readiness 503; the worker fails its initial DB check and exits 1.

See [local PostgreSQL setup](docs/development/local-postgresql.md) for native prerequisites and guarded reset, and the [API foundation guide](docs/api.md) for configuration, health/error contracts, logging, and shutdown. See [Prisma/migration workflows](docs/development/prisma.md) for code generation, schema ownership, and destructive test-database boundaries. Docker/Compose is deferred. SMTP/durable email processing belongs to M2; private storage to M4.

## Development commands

Run from the repository root:

| Command                                                | Purpose                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `npm run dev`                                          | Start Vite and the API TypeScript runner together.                                   |
| `npm run build`                                        | Type-check/build web assets and compile API source.                                  |
| `npm run lint`                                         | Lint both workspaces and root JavaScript configuration; warnings fail.               |
| `npm run typecheck`                                    | Check web/browser, Vite/Node configuration, API, and test types without emitting.    |
| `npm test`                                             | Run deterministic suites followed by guarded PostgreSQL integration tests.           |
| `npm run prisma:generate`                              | Regenerate ignored typed Prisma client without connecting to PostgreSQL.             |
| `npm run prisma:deploy` / `prisma:status`              | Apply/check reviewed migrations on the guarded local development target.             |
| `npm run test:integration`                             | Reset only the marked test schema, apply migrations, and run real PostgreSQL checks. |
| `npm run worker`                                       | Start the separate TypeScript worker; DB startup check, then idle with no jobs.      |
| `npm run start:worker`                                 | Start the compiled worker after building.                                            |
| `npm run format`                                       | Format source, configuration, and README with Prettier.                              |
| `npm run format:check`                                 | Check formatting without changing files.                                             |
| `npm run start --workspace @document-collection/api`   | Start compiled API after a build.                                                    |
| `npm run preview --workspace @document-collection/web` | Preview built web assets on `127.0.0.1:4173`.                                        |

The root `test` script runs deterministic infrastructure/frontend/API tests followed by real PostgreSQL integration tests; it now requires the marked local database. Use `npm run test:unit` for database-independent checks. Use `npm run test:infra` for just the local database helper guards and `npm run db:check` for real database readiness/authentication. A separate guarded PostgreSQL schema/registration integration suite now runs with `npm run test:integration`; it resets only its marked test schema. Frontend Vitest/Testing Library tests cover registration form states and route placeholders; the guarded Chromium smoke is available through `npm run test:e2e`. See the [test guide](docs/testing/README.md) for setup, isolation, browser installation, and cleanup.

Use `npm run dev --workspace @document-collection/web` or `npm run dev --workspace @document-collection/api` to run one application. Run `npm run worker` in a separate terminal; root `dev` deliberately starts only web/API. API and worker both handle Ctrl+C/SIGTERM with bounded cleanup. The root lockfile owns dependency resolution for both workspaces; clean installs generate the ignored Prisma client without a database connection. Dependencies are saved exactly; TypeScript 6.0.3 is selected because the pinned TypeScript ESLint parser supports versions below 6.1. Registry peer compatibility and actual build/type/lint checks determine upgrades.

Prettier excludes the existing specification, AGENTS.md, planning/architecture documents, lockfile, and generated output to keep source formatting changes separate from documentation. ESLint uses typed rules and distinct browser/Node globals. No shared workspace is created until code genuinely needs sharing. The pinned npm install policy permits esbuild 0.28.2's install script and skips the unused optional fsevents install script.

See validation records for [#2 scaffolding](docs/planning/m1/validation-issue-2.md), [#3 PostgreSQL](docs/planning/m1/validation-issue-3.md), [#4 API/worker](docs/planning/m1/validation-issue-4.md), and [#5 schema/migrations](docs/planning/m1/validation-issue-5.md) for executed checks and limitations. Issue #6 registration evidence is recorded in [its validation record](docs/planning/m1/validation-issue-6.md).

## Repository structure

```text
apps/web/          React/Vite application and browser/build TypeScript configs
apps/api/src/      App/server, config, middleware, health, DB adapter, and idle worker
apps/api/tests/    Config, health/error, pool, import, and shutdown tests
```

The API uses native ESM with NodeNext TypeScript resolution and `.js` import specifiers; its production build excludes tests. Vite handles browser bundling. The native/local PostgreSQL lifecycle helper now lives in `infra/postgres/`. The Prisma client shares the runtime PostgreSQL pool; the [data model](docs/data-model.md) describes four initial tables and deferred constraints. Private object storage, SMTP, login/logout sessions, and actual job processing remain planned. Service setup is staged by milestone; see [ADR 0005](docs/decisions/0005-defer-docker.md).

## Project documentation

- [Product and engineering specification](document-collection-saas-spec.md)
- [Identity/tenancy data model](docs/data-model.md)
- [Prisma/migration workflow](docs/development/prisma.md)
- [API foundation](docs/api.md)
- [Architecture baseline](docs/architecture.md)
- [Local PostgreSQL setup](docs/development/local-postgresql.md)
- [Implementation checklist](docs/implementation-checklist.md)
- [M1 implementation plan](docs/planning/m1/implementation-plan.md)
- [M1 issue manifest](docs/planning/m1/issues.json)
- [M1 Kanban board](https://github.com/users/ktul15/projects/17/views/1) (project owner access required)
- [GitHub issues](https://github.com/ktul15/document-collection-saas/issues)
- [M1 milestone](https://github.com/ktul15/document-collection-saas/milestone/1)

## Demo data

Use fictional organizations and synthetic documents only. Do not commit credentials or real financial records. Local service data belongs under ignored `infra/data/` or `.local/` directories when services are introduced.

## Frontend routes and API integration

The web shell provides `/`, `/register`, `/login`, `/staff`, `/client`, and a not-found page. `/login` explains M2 availability; staff/client routes are public layout placeholders with no authenticated data or authorization guarantee. Owner registration calls the actual backend and never creates a session. Clients join by invitation in M2.

`npm run dev` starts Vite on `http://127.0.0.1:5173` and the API on port 3001. Vite proxies `/api` to `http://127.0.0.1:3001`; keep that API port or deliberately change `apps/web/vite.config.ts`. No browser database credentials or VITE secrets are required. Use synthetic account details for local tests; successful registrations persist in whichever database the API targets. The frontend uses relative `/api/v1` requests with no registration cookies.

Production hosting must route `/api/*` to the API before the SPA fallback, serve static assets normally, and rewrite other frontend paths to `index.html` for direct React Router navigation. Vite's dev proxy is not included in the production build. `npm run preview --workspace @document-collection/web` serves static output only and does not provide an API proxy. No external deployment was performed.

`npm test` includes both workspace suites plus PostgreSQL integration; `npm run test --workspace @document-collection/web` runs only frontend tests. [Issue #7 validation](docs/planning/m1/validation-issue-7.md) records the browser smoke, commands, and platform limitations. The narrow frontend Zod schema mirrors the API's registration rules; keep both aligned until a shared DTO package is justified. No query-cache persistence or credential storage is configured.

## Automated browser smoke

After `npm run db:setup` and `npm run db:prepare-tests`, run `npm run test:browser:install` once for the pinned Chromium binary, then `npm run test:e2e`. The wrapper applies fresh test migrations, builds the application, starts dedicated servers on ports 4318/4178, verifies persisted registration, and cleans up. It never reuses a development server. Do not export development DATABASE_URL into this command. Both `npm test` and browser smoke are destructive only to the marked test schema. Browser smoke remains a separate command, not part of `npm test`.

See [the test guide](docs/testing/README.md) and [issue #8 validation](docs/planning/m1/validation-issue-8.md). The [CI workflow guide](docs/ci/README.md) documents native runner provisioning and all check stages; actual run evidence is tracked separately. Full lifecycle acceptance remains M6.

## Continuous integration

[GitHub Actions CI](.github/workflows/ci.yml) checks every PR to `dev`/`main` (including documentation-only changes), pushes to those branches, and manual runs. It uses pinned Node/npm and SHA-pinned official actions, creates an isolated native PostgreSQL 18 cluster on Ubuntu 24.04, and runs schema validation/migrations, formatting, lint, typecheck, deterministic/PostgreSQL tests, production builds, and Chromium registration smoke. No repository secrets, external database or Docker setup is required. Cleanup stops only the marked disposable cluster.

See [CI design and troubleshooting](docs/ci/README.md) and [issue #9 validation](docs/planning/m1/validation-issue-9.md). The [verified PR run](https://github.com/ktul15/document-collection-saas/actions/runs/51336676185) passed all stages on Ubuntu 24.04 with PostgreSQL 18.7 and Chromium. Branch protection and deployment are not configured here.
