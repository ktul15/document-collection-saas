# Repository Guidelines

## Project Structure & Module Organization

This repository has a runnable TypeScript web/API scaffold. Read `document-collection-saas-spec.md`, the product and engineering baseline, before implementing features. `README.md` documents setup and commands; `docs/planning/m1/` records the implementation plan and GitHub tracking. A native/local PostgreSQL lifecycle helper is available; API/worker configuration, database connectivity/readiness, and safe lifecycle/error handling are available. Issue #5 adds the identity/tenancy Prisma schema and reviewed migrations. Issue #6 adds transactional owner registration without session issuance. Issue #7 adds responsive public routes and an API-backed owner-registration form. Issue #8 adds shared guarded database testing and a Chromium registration smoke. Issue #9 adds baseline GitHub Actions checks validated on Ubuntu 24.04 with native PostgreSQL 18 and Chromium; inspect each PR run before merging. Login/logout, business workflows, and job processing remain unimplemented.

Use the npm workspace layout below; feature modules, infrastructure, and shared packages are introduced as needed:

- `apps/web/src/`: React/Vite shell with `app/` routing, `features/auth/` registration, `components/` form primitives, and `api/` registration transport; `apps/web/tests/` contains Vitest/Testing Library form and route tests.
- `apps/api/src/`: importable app factory, server, `config/`, `middleware/`, health `routes/`, database adapter under `infrastructure/`, `runtime/`, and an idle `worker/` entry point. Registration uses `modules/auth/`; additional domain modules arrive with their features.
- `apps/api/tests/`: deterministic config/middleware/pool/shutdown tests; `integration/` contains separately invoked real PostgreSQL schema checks.
- `apps/api/prisma/`: schema and reviewed SQL migrations; generated client under `src/generated/prisma/` is ignored and regenerated, not edited.
- `packages/shared/`: shared DTOs and validation schemas where useful.
- `docs/`: architecture, data model, API/development/testing/CI guides and decisions; read `docs/planning/m2/handoff.md` before M2 implementation.
- `infra/postgres/`: isolated local PostgreSQL lifecycle helper and reset-safety tests. Read `docs/development/local-postgresql.md` before database operations.
- `.github/workflows/ci.yml`: baseline checks on Ubuntu with native PostgreSQL; read `docs/ci/README.md` for stages and permissions.
- `infra/`: other infrastructure support as needed. Keep sample documents synthetic and clearly marked as demo data.

Use a modular monolith with separate API and worker processes.

## Build, Test, and Development Commands

Use Node 24.21.0 and npm 11.19.0 as documented in `README.md`. Run from the repository root:

- `npm ci`: install both workspaces from the root lockfile.
- `npm run dev`: start web and API together; frontend reloads, while API edits require restarting.
- `npm run build`: build frontend and backend for production.
- `npm run worker` / `npm run start:worker`: start the source/compiled idle worker; compiled startup requires a build.
- `npm run lint` and `npm run typecheck`: check style and types.
- `npm test`: run deterministic infrastructure/web/API suites followed by guarded real PostgreSQL integration; requires the marked test database. `npm run test:unit` runs only deterministic suites.
- `npm run db:prepare-tests`: provision only marked local test/shadow resources.
- `npm run prisma:generate` / `prisma:validate` / `prisma:deploy` / `prisma:status`: generate/validate or migrate/check the guarded local target.
- `npm run test:integration`: destructive only to the marked test database public schema; read `docs/development/prisma.md` first.
- `npm run db:setup` / `db:start` / `db:stop` / `db:restart`: manage only the marked project PostgreSQL cluster.
- `npm run db:check` / `db:status`: check authenticated SQL/readiness or current status. `db:reset` is a separate destructive operation requiring exact confirmation; consult the database guide.
- `npm run format` / `npm run format:check`: format or check source/configuration and README with Prettier.
- `npm run test:browser:install` / `npm run test:e2e`: install pinned Chromium, then run the guarded real registration browser smoke; read `docs/testing/README.md` first.

Commit dependency changes with the root lockfile. Issue #3 provides native/local PostgreSQL setup with generated ignored credentials; API/worker entry points now load the root `.env` and probe database connectivity; Prisma shares that pool and committed migrations are applied explicitly, never at startup. Docker/Compose is deferred. Local SMTP sink/durable delivery setup belongs to M2 and private storage setup to M4. Deterministic tests/code generation do not require a database; the guarded schema integration command does. The worker startup probe and API readiness need PostgreSQL; liveness is DB-independent. Read `docs/api.md` for configuration/health/shutdown contracts.

## Coding Style & Naming Conventions

Use strict TypeScript, feature-based modules, thin routes, and explicit service/data-access boundaries. Adopt two-space indentation, PascalCase React components, and camelCase functions and variables. ESLint checks TypeScript with type information and separate browser/Node globals. Prettier formats source/configuration and README; specification, contributor, and planning documents are excluded as documented in `.prettierignore`.

## Testing Guidelines

Node test-runner tests cover infrastructure reset guards; Vitest and Supertest cover config, middleware/health, pool behavior, and shutdown. Real schema/transaction tests run separately against the marked local test database. Shared PostgreSQL helpers, exclusive runner orchestration and a Chromium registration smoke are available; full lifecycle E2E remains future work. Prefer `*.test.ts` for unit/integration tests and `*.spec.ts` for browser tests. Cover tenant isolation, authorization, immutable submission versions, state transitions, idempotency, and worker concurrency. Integration tests need a dedicated real PostgreSQL test database with committed migrations applied. No numeric coverage threshold is specified; satisfy the specification’s acceptance checks and report actual results.

## Commit and Pull Request Guidelines

Use Conventional Commits, preferably scoped, such as `feat(orders): add order history UI` or `fix(delivery): reject stale status transitions`.

PRs must include a concise description, a linked issue (`Closes #<id>` where applicable), test commands/results, and screenshots or recordings for Flutter UI changes. Explicitly note migrations and required Firebase, Stripe, Maps, environment, or device-networking changes.

## Git and Issue Workflow

The required branch hierarchy is `feature/* -> dev -> main`.

- Always manage the GitHub Project card for an issue: move it to **In Progress** when work starts and to **Done** after the issue is completed.
- Always create feature branches from an up-to-date `dev`, never from `main`.
- Name branches `feature/<issue-number>-<short-description>`, for example `feature/21-product-filters`.
- Do not commit directly to `main` or `dev`.
- Include `Closes #<issue-number>` in the commit body so GitHub associates the commit with the issue.
- Merge the feature branch into `dev` only after the feature is complete and its relevant checks pass.
- After pushing `dev`, close the GitHub issue with a short comment identifying the feature branch and `dev` as the merge target.
- Update `main` only by merging `dev`; never commit directly to `main`.

Start a feature with:

```sh
git checkout dev
git pull origin dev
git checkout -b feature/<issue-number>-<short-description>
```

Finish a feature with:

```sh
git checkout dev
git merge --no-ff feature/<issue-number>-<short-description>
git push origin dev
gh issue close <issue-number> --comment "Resolved in feature/<issue-number>-<short-description>, merged into dev."
```

## Mandatory Pre-Commit Review

Before committing:

1. Run the `senior-code-reviewer` agent on every changed file.
2. List every issue or suggestion it identifies with a short description.
3. Ask the user which fixes to apply before proceeding with the commit.
4. Keep unrelated user changes out of the issue commit. Do not stage or commit until the review-and-selection step is complete.

## Mandatory Completion Summary

After the feature is merged into `dev`, pushed, the GitHub issue is closed, and its project card is moved to **Done**, provide a written summary covering:

- **Why:** the business or product reason the feature was built.
- **What:** the endpoints, behavior, and key decisions implemented.
- **How:** the technical approach, patterns, and non-obvious design choices.
- **Validation:** the exact automated/manual checks run and any remaining limitations.
- **Modified files:** every created or changed file, with a one-line description of its change.

These rules are mandatory for all contributors and agents.

## Security & Configuration

Never commit secrets or real client documents. Provide safe `.env.example` placeholders, enforce server-side tenant authorization, and keep object storage private. Guard seed/reset commands against production targets.
