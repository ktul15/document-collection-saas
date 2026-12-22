# Repository Guidelines

## Project Structure & Module Organization

This repository currently contains only `document-collection-saas-spec.md`, the product and engineering baseline. Read it before implementing features. Application directories, tooling, and Git history do not yet exist.

Follow the specification’s proposed TypeScript workspace layout when scaffolding:

- `apps/web/src/`: React/Vite frontend, organized into `app/`, `features/`, `components/`, and `api/`.
- `apps/api/src/`: Express API and worker, with domain `modules/`, `middleware/`, `infrastructure/`, `worker/`, and `config/`.
- `packages/shared/`: shared DTOs and validation schemas where useful.
- `docs/`: architecture, data model, API documentation, and decisions.
- `infra/`: infrastructure configuration. Keep sample documents synthetic and clearly marked as demo data.

Use a modular monolith with separate API and worker processes.

## Build, Test, and Development Commands

No runnable scripts are currently configured. When scaffolding, document exact setup commands in `README.md` and expose workspace scripts such as:

- `npm run dev`: start local application development.
- `npm run build`: build frontend and backend for production.
- `npm run lint` and `npm run typecheck`: check style and types.
- `npm test`: run automated unit and integration tests.
- `npm run test:e2e`: run browser acceptance tests.

These are proposed script names, not existing commands. Commit a dependency lockfile and configure Docker Compose for MongoDB replica set, MinIO, and Mailpit.

## Coding Style & Naming Conventions

Use strict TypeScript, feature-based modules, thin routes, and explicit service/data-access boundaries. Adopt two-space indentation, PascalCase React components, and camelCase functions and variables. Configure formatting and linting during scaffolding; no formatter or linter is installed yet.

## Testing Guidelines

Use the specified Vitest, Supertest, and Playwright stack. Prefer `*.test.ts` for unit/integration tests and `*.spec.ts` for browser tests. Cover tenant isolation, authorization, immutable submission versions, state transitions, idempotency, and worker concurrency. Integration tests need a real test MongoDB replica set. No numeric coverage threshold is specified; satisfy the specification’s acceptance checks and report actual results.

## Commit & Pull Request Guidelines

No Git history establishes commit conventions. Use concise imperative subjects, optionally prefixed with `feat:`, `fix:`, or `docs:`. PRs should describe behavior changes, link relevant issues or specification requirements, list checks run and limitations, and include screenshots for UI changes.

## Security & Configuration

Never commit secrets or real client documents. Provide safe `.env.example` placeholders, enforce server-side tenant authorization, and keep object storage private. Guard seed/reset commands against production targets.
