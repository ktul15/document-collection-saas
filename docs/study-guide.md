# Project Study Guide

A sequential guide to studying `document_collection_saas` as if you were building it from scratch. The repository was constructed in clean, ordered feature branches—each one representing a distinct engineering layer.

> **Source-of-truth note:** `README.md` line 25 still contains an outdated line from before Issue #6 stating that `/api/v1/auth/register` returns `404`. Trust `apps/api/src/app.ts` and `apps/api/src/modules/auth/routes.ts`—the endpoint is implemented and returns `201`.

---

## Stage 0: Orient Yourself on the Product & Rules (Before Any Code)

**Why first:** You can't evaluate architecture choices without knowing the domain constraints (multi-tenancy, immutable versions, server-side sessions, worker leases).

- **Read:**
  - [document-collection-saas-spec.md](../document-collection-saas-spec.md) (focus on §§ 1, 4, 9, 10, 17 first)
  - [architecture.md](architecture.md)
  - ADRs in `docs/decisions/`:
    - [0001-modular-monolith.md](decisions/0001-modular-monolith.md)
    - [0002-tenant-relational-integrity.md](decisions/0002-tenant-relational-integrity.md)
    - [0003-server-side-sessions.md](decisions/0003-server-side-sessions.md)
    - [0004-schema-and-migration-ownership.md](decisions/0004-schema-and-migration-ownership.md)
    - [0005-defer-docker.md](decisions/0005-defer-docker.md)
  - [implementation-checklist.md](implementation-checklist.md) (what is complete vs. planned)

> **Mental model:** One modular monolith repository, two backend processes (`api` and `worker`) sharing PostgreSQL, a React SPA, and strict multi-tenant isolation enforced on the server.

---

## Stage 1: Set Up the TypeScript Monorepo (`74961ce` — Issue #2)

**Builder mindset:** *"How do I wire up React/Vite and Node/Express with strict TypeScript, ESM, linting, and formatting before adding features?"*

- **Inspect:** `git show 74961ce --stat`
- **Read:**
  - [package.json](../package.json) (workspaces, `allowScripts`, root scripts, pinned Node 24 / npm 11)
  - [tsconfig.base.json](../tsconfig.base.json)
  - [eslint.config.js](../eslint.config.js) (separate browser vs. Node globals, type-aware rules)
  - [apps/api/package.json](../apps/api/package.json) and [apps/web/package.json](../apps/web/package.json)
- **Key concept:** The API uses native ESM with `NodeNext` resolution (notice `.js` extensions in TypeScript imports), while Vite bundles the frontend.

---

## Stage 2: Build Safe Local PostgreSQL Lifecycle (`f5a2462` — Issue #3)

**Builder mindset:** *"Docker is deferred—how do I run an isolated local PostgreSQL cluster that won't accidentally destroy a real database?"*

- **Inspect:** `git show f5a2462 --stat`
- **Read:**
  - [development/local-postgresql.md](development/local-postgresql.md)
  - [infra/postgres/local-db.js](../infra/postgres/local-db.js)
  - [infra/postgres/local-db.test.js](../infra/postgres/local-db.test.js)
- **Look for:** How marker files, `.local/postgres/`, and explicit reset confirmation guards protect against destructive mistakes.

---

## Stage 3: Build the API & Worker Runtime Foundation (`d67e1dc` — Issue #4)

**Builder mindset:** *"Before writing any business endpoint, how do I make processes configurable, observable, safe on errors, and cleanly shut down?"*

- **Inspect:** `git show d67e1dc --stat`
- **Read in this order:**
  1. [api.md](api.md) (contract overview)
  2. [environment.ts](../apps/api/src/config/environment.ts) (fail-fast config validation)
  3. [logger.ts](../apps/api/src/runtime/logger.ts) and [shutdown.ts](../apps/api/src/runtime/shutdown.ts)
  4. [connection.ts](../apps/api/src/infrastructure/database/connection.ts) (shared `pg` pool + Prisma adapter)
  5. [request-context.ts](../apps/api/src/middleware/request-context.ts) and [errors.ts](../apps/api/src/middleware/errors.ts)
  6. [health.ts](../apps/api/src/routes/health.ts) (DB-independent `/live` vs. DB-checked `/ready`)
  7. [app.ts](../apps/api/src/app.ts), [server.ts](../apps/api/src/server.ts), and [worker/index.ts](../apps/api/src/worker/index.ts)
- **Look for:** Dependency injection in `createApp(...)` and `startApi()`—this makes testing straightforward without booting real servers or relying on globals.
- **Matching tests:** [config.test.ts](../apps/api/tests/config.test.ts), [database.test.ts](../apps/api/tests/database.test.ts), [app.test.ts](../apps/api/tests/app.test.ts), and [shutdown.test.ts](../apps/api/tests/shutdown.test.ts).

---

## Stage 4: Design Identity & Tenancy Persistence (`9ec6c54` — Issue #5)

**Builder mindset:** *"What is the smallest set of tables needed for multi-tenant identity, and how do we guarantee integrity in PostgreSQL itself?"*

- **Inspect:** `git show 9ec6c54 --stat`
- **Read in this order:**
  1. [data-model.md](data-model.md) and [development/prisma.md](development/prisma.md)
  2. [schema.prisma](../apps/api/prisma/schema.prisma) (`User`, `Organization`, `Membership`, `Session`)
  3. [migration.sql](../apps/api/prisma/migrations/202612230001_identity_tenancy/migration.sql) — pay special attention to the hand-reviewed `CHECK` constraints at the bottom (normalized email, non-blank strings, hex SHA-256 `token_hash`, expiry order) that Prisma cannot express on its own.
  4. [infra/postgres/prisma.js](../infra/postgres/prisma.js) (guarded migration/test runner wrapper)
- **Matching tests:** [identity.test.ts](../apps/api/tests/integration/identity.test.ts).

---

## Stage 5: Implement Your First Vertical Slice — Backend Registration (`34f3091` — Issue #6)

**Builder mindset:** *"How do we implement `POST /api/v1/auth/register` cleanly across route → validation → service → transactional store?"*

- **Inspect:** `git show 34f3091 --stat`
- **Trace a single request top-to-bottom:**
  1. [routes.ts](../apps/api/src/modules/auth/routes.ts) — rate limiting, `safeParse`, safe field names only, `Cache-Control: no-store`, `201`
  2. [registration-schema.ts](../apps/api/src/modules/auth/registration-schema.ts) — Zod normalization and validation
  3. [password.ts](../apps/api/src/modules/auth/password.ts) — Argon2 hashing
  4. [registration-service.ts](../apps/api/src/modules/auth/registration-service.ts) — concurrency cap (`active >= 2`) so password hashing cannot exhaust memory/CPU under burst load
  5. [registration-store.ts](../apps/api/src/modules/auth/registration-store.ts) — atomic `$transaction` creating `User` + `Organization` + `OWNER` `Membership`, mapping Prisma `P2002` to `EMAIL_ALREADY_REGISTERED`
- **Matching tests:** [tests/registration.test.ts](../apps/api/tests/registration.test.ts) (unit) and [tests/integration/registration.test.ts](../apps/api/tests/integration/registration.test.ts) (real PostgreSQL rollback/uniqueness).

---

## Stage 6: Connect the React Web Shell (`91d1200` — Issue #7)

**Builder mindset:** *"How does the browser talk to the API cleanly, handle every error/loading state accessibly, and stay honest about unbuilt routes?"*

- **Inspect:** `git show 91d1200 --stat`
- **Read in this order:**
  1. [vite.config.ts](../apps/web/vite.config.ts) (notice how `/api` proxies to port `3001`)
  2. [main.tsx](../apps/web/src/main.tsx) and [App.tsx](../apps/web/src/App.tsx)
  3. [Routes.tsx](../apps/web/src/app/Routes.tsx) (layout, skip link, focus management on route change, placeholder routes)
  4. [Button.tsx](../apps/web/src/components/Button.tsx) and [FormField.tsx](../apps/web/src/components/FormField.tsx)
  5. [api/registration.ts](../apps/web/src/api/registration.ts) (transport layer + mirrored narrow Zod contract)
  6. [RegisterPage.tsx](../apps/web/src/features/auth/RegisterPage.tsx)
- **Matching tests:** [registration.test.tsx](../apps/web/tests/registration.test.tsx).

---

## Stage 7: Harden the Testing Foundation (`ce8e6d2` — Issue #8)

**Builder mindset:** *"How do we make integration and browser E2E tests repeatable, isolated, and safe against accidentally hitting dev data?"*

- **Inspect:** `git show ce8e6d2 --stat`
- **Read:**
  - [testing/README.md](testing/README.md)
  - [tests/support/postgres.ts](../apps/api/tests/support/postgres.ts)
  - [infra/postgres/test-processes.js](../infra/postgres/test-processes.js) and [infra/postgres/browser-tests.js](../infra/postgres/browser-tests.js)
  - [registration.spec.ts](../apps/api/tests/e2e/registration.spec.ts) (real Chromium smoke verifying UI + persisted DB row)

---

## Stage 8: Automate Everything in CI (`feature/9-baseline-ci` — Issue #9)

**Builder mindset:** *"How do we verify the entire stack from scratch on a clean Linux runner with no Docker and no secrets?"*

- **Read:**
  - [ci/README.md](ci/README.md)
  - [.github/workflows/ci.yml](../.github/workflows/ci.yml)

---

## How to Study Actively (Like the Developer)

1. **Use git as a time machine:** Each commit above is a self-contained PR. Run `git show <hash>` to view the exact diff for one step without noise from later steps.
2. **Read the validation journal after each stage:** Check `docs/planning/m1/validation-issue-*.md` (issues #2 through #9) for what was tested, why decisions were made, and what limitations remained.
3. **Run the verification loop as you go:**
   - Unit / no DB: `npm run test:unit`
   - Real PostgreSQL integration: `npm run test:integration`
   - Full browser smoke: `npm run test:e2e`
   - Live app: `npm run dev` (and `npm run worker` in a second terminal to observe the separate worker lifecycle)
4. **Predict the next milestone before reading it:** Before opening [planning/follow-ups/m2-email-delivery.md](planning/follow-ups/m2-email-delivery.md), sketch how you would add login/sessions (the `sessions` table already exists in `schema.prisma`), workspace switching, and async invitation emails.
