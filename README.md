# Document Collection SaaS

A multi-tenant document collection and review application for small bookkeeping and accounting firms.

**Status:** Web/API workspace scaffold delivered in issue #2. No authentication, database persistence, document workflows, or worker processing is implemented yet.

## Requirements and setup

Use **Node 24.21.0** (`.nvmrc`) and **npm 11.19.0** (`packageManager`). Other Node majors are intentionally unsupported until verified. With nvm installed:

```sh
nvm install
nvm use
npm install --global npm@11.19.0
npm ci
npm run dev
```

The root command runs both applications and terminates the companion process if either exits. Vite reloads frontend edits; restart the command after API edits. The API runner deliberately exits on startup errors so the root command can fail promptly. Press Ctrl+C to stop both. Ports are fixed during scaffolding: a port conflict fails startup instead of silently selecting another port.

- Web: <http://127.0.0.1:5173> — a development placeholder page.
- API: <http://127.0.0.1:3001> — an empty Express application; all routes currently return 404, including `/api/v1/auth/register`. No health endpoints exist yet.

No `.env` file or external service is required for the current scaffold. Issue #3 will set up native/local PostgreSQL and development configuration without Docker. Validated configuration, health/error middleware, and the worker entry point arrive in #4. Local SMTP sink/durable delivery setup belongs to M2 and private object storage setup to M4. Docker/Compose is deferred; no services have been provisioned by this planning change.

## Development commands

Run from the repository root:

| Command                                                | Purpose                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `npm run dev`                                          | Start Vite and the API TypeScript runner together.                                   |
| `npm run build`                                        | Type-check/build web assets and compile API source.                                  |
| `npm run lint`                                         | Lint both workspaces and root JavaScript configuration; warnings fail.               |
| `npm run typecheck`                                    | Check web/browser, Vite/Node configuration, API, and test types without emitting.    |
| `npm test`                                             | Run the API scaffold's Vitest/Supertest tests once; failures and missing tests fail. |
| `npm run format`                                       | Format source, configuration, and README with Prettier.                              |
| `npm run format:check`                                 | Check formatting without changing files.                                             |
| `npm run start --workspace @document-collection/api`   | Start compiled API after a build.                                                    |
| `npm run preview --workspace @document-collection/web` | Preview built web assets on `127.0.0.1:4173`.                                        |

The root `test` script deliberately targets the API workspace: the current tests verify listener-free app construction and that unimplemented business routes are unavailable. No frontend tests, database integration suite, or browser acceptance suite exists yet. Add relevant tests alongside features; #8 supplies shared database isolation and browser smoke infrastructure.

Use `npm run dev --workspace @document-collection/web` or `npm run dev --workspace @document-collection/api` to run one application. The root lockfile owns dependency resolution for both workspaces. Dependencies are saved exactly; TypeScript 6.0.3 is selected because the pinned TypeScript ESLint parser supports versions below 6.1. Registry peer compatibility and actual build/type/lint checks determine upgrades.

Prettier excludes the existing specification, AGENTS.md, planning/architecture documents, lockfile, and generated output to keep source formatting changes separate from documentation. ESLint uses typed rules and distinct browser/Node globals. No shared workspace is created until code genuinely needs sharing. The pinned npm install policy permits esbuild 0.28.2's install script and skips the unused optional fsevents install script.

See the [issue #2 validation record](docs/planning/m1/validation-issue-2.md) for executed checks and limitations.

## Repository structure

```text
apps/web/          React/Vite application and browser/build TypeScript configs
apps/api/src/      Express app factory and independent server entry point
apps/api/tests/    Listener/import and unavailable-route smoke tests
```

The API uses native ESM with NodeNext TypeScript resolution and `.js` import specifiers; its production build excludes tests. Vite handles browser bundling. Native/local PostgreSQL/Prisma, private S3-compatible development storage, a local SMTP sink, and the separate worker remain planned. Service setup is staged by milestone; see [ADR 0005](docs/decisions/0005-defer-docker.md).

## Project documentation

- [Product and engineering specification](document-collection-saas-spec.md)
- [Architecture baseline](docs/architecture.md)
- [Implementation checklist](docs/implementation-checklist.md)
- [M1 implementation plan](docs/planning/m1/implementation-plan.md)
- [M1 issue manifest](docs/planning/m1/issues.json)
- [M1 Kanban board](https://github.com/users/ktul15/projects/17/views/1) (project owner access required)
- [GitHub issues](https://github.com/ktul15/document-collection-saas/issues)
- [M1 milestone](https://github.com/ktul15/document-collection-saas/milestone/1)

## Demo data

Use fictional organizations and synthetic documents only. Do not commit credentials or real financial records. Local service data belongs under ignored `infra/data/` or `.local/` directories when services are introduced.
