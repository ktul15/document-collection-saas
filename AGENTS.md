# Repository Guidelines

## Project Structure & Module Organization

This repository is in the planning stage. Read `document-collection-saas-spec.md`, the product and engineering baseline, before implementing features. `README.md` and `docs/planning/m1/` describe the implementation plan and GitHub tracking. Application directories and runnable tooling do not yet exist.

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

These are proposed script names, not existing commands. Commit a dependency lockfile and configure Docker Compose for PostgreSQL, MinIO, and Mailpit.

## Coding Style & Naming Conventions

Use strict TypeScript, feature-based modules, thin routes, and explicit service/data-access boundaries. Adopt two-space indentation, PascalCase React components, and camelCase functions and variables. Configure formatting and linting during scaffolding; no formatter or linter is installed yet.

## Testing Guidelines

Use the specified Vitest, Supertest, and Playwright stack. Prefer `*.test.ts` for unit/integration tests and `*.spec.ts` for browser tests. Cover tenant isolation, authorization, immutable submission versions, state transitions, idempotency, and worker concurrency. Integration tests need a dedicated real PostgreSQL test database with committed migrations applied. No numeric coverage threshold is specified; satisfy the specification’s acceptance checks and report actual results.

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
