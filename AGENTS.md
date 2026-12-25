# Repository Guidelines

## Read Before Working

- Before feature implementation, read `document-collection-saas-spec.md` (product/engineering baseline) and, for M2, `docs/planning/m2/handoff.md`.
- Use `README.md` for setup, commands, and pinned Node/npm versions. Use milestone plans and live GitHub issues for scope/dependencies; do not infer current completion from historical plans.
- Before database operations, read `docs/development/local-postgresql.md`; before Prisma/integration operations, read `docs/development/prisma.md`.
- Read `docs/testing/README.md` before browser tests, `docs/ci/README.md` for CI changes, and `docs/api.md` for configuration, health, and shutdown contracts.

## Architecture and Style

Use a strict TypeScript modular monolith with separate API and worker processes, feature modules, thin routes, and explicit service/data-access boundaries.

- `apps/web/`: React/Vite UI and web tests.
- `apps/api/src/`: API, domain modules, infrastructure, runtime, and worker.
- `apps/api/tests/`: deterministic tests and guarded PostgreSQL integration tests.
- `apps/api/prisma/`: schema and reviewed SQL migrations. Regenerate the ignored client; never edit generated code or applied migrations. Apply migrations explicitly, never at startup.
- `packages/shared/`: shared DTOs and validation.
- `infra/`: local service helpers; `docs/`: contracts, decisions, plans, and validation records.

Use two-space indentation, PascalCase components, camelCase functions/variables, ESLint, and Prettier within `.prettierignore` boundaries. Commit dependency changes with the root lockfile. Docker/Compose remains deferred; private storage belongs to M4.

## Validation and Safety

Run relevant checks from the repository root using documented commands: lint, typecheck, formatting, unit tests, build, and Prisma/integration/browser checks as appropriate. The user inspects each actual PR CI run before merging unless they explicitly delegate that work.

- Deterministic tests/code generation need no database. Integration tests require the dedicated marked test database and committed migrations; reuse guarded helpers and exclusive orchestration. `npm test` includes integration tests; `npm run test:unit` does not.
- Integration tests reset the marked test database public schema. `db:reset` requires exact confirmation under the database guide. Guard all seed/reset operations against production targets.
- Prefer `*.test.ts` for unit/integration tests and `*.spec.ts` for browser tests. Cover applicable tenant isolation, authorization, immutable submission versions, state transitions, idempotency, and worker concurrency. Meet specification acceptance checks and report actual results; no numeric coverage threshold applies.
- Never commit secrets or real client documents. Use safe `.env.example` placeholders and synthetic, clearly marked demo data. Enforce server-side tenant authorization and private object storage.

## Efficient Issue Work

- Keep scope limited to the assigned issue, reuse existing patterns, and avoid unrelated refactoring.
- Read required baseline documents and targeted code sections. Reuse information already read; avoid repeated large reads and requests that produce truncated output.
- Run static checks before expensive integration/browser tests. Use focused checks during implementation, then complete required final validation. Rerun checks only when relevant changes, failures, or unresolved concerns justify it; reuse successful build/check results when their inputs are unchanged.
- Avoid repeated short polling of processes or review agents; use completion notifications or appropriately sized waits while keeping the user informed.
- Keep progress updates, validation records, and final reports concise. Record actual commands/results and material limitations without repeating implementation details across documents.

## Git, Issues, and PRs

Required hierarchy: `feature/* -> dev -> main`.

The user owns branch preparation, GitHub issue/project updates, staging, commits, pushes, PR creation/updates, CI monitoring, and merges. Agents may inspect Git/GitHub read-only, but must not perform Git or GitHub mutations unless the user explicitly delegates the specific work. Approval to apply review fixes alone does not authorize staging, committing, or other Git/GitHub mutations.

For issue work, implement on the user-prepared feature branch. Inspect its name, status, and base read-only; if it is missing, incorrect, or not based on up-to-date `dev`, report the discrepancy and ask the user to prepare it. Preserve unrelated user changes.

The user follows this delivery workflow unless explicitly delegating individual steps:

1. Move the issue's GitHub Project card to **In Progress**.
2. Create `feature/<issue-number>-<short-description>` from up-to-date `dev` (`git checkout dev`, `git pull origin dev`, then create the branch). Never branch from `main` or commit directly to `dev`/`main`.
3. Use scoped Conventional Commits and include `Closes #<issue-number>` in the commit body.
4. After completion and passing relevant checks, merge the feature into `dev` with `--no-ff`, then push `dev`.
5. Close the issue with a comment identifying the feature branch and `dev` merge target; move its card to **Done**.
6. Update `main` only by merging `dev`.

PRs require a concise description, linked issue, test commands/results, screenshots or recordings for Flutter UI changes, and explicit migration/environment/service/device-networking requirements (including Firebase, Stripe, or Maps where applicable).

## Mandatory Pre-Commit Review

Before staging or committing:

1. Run the `senior-code-reviewer` agent on every changed file.
2. List every issue or suggestion with a short description.
3. List the findings and pause for the user's fix selection before applying review fixes or handing off for staging/commit.
4. Apply selected fixes, validate affected behavior, and have the reviewer check the fixes. Present any new findings for selection; avoid repeating unchanged checks or reviews.
5. Complete review and user selection before staging or committing; exclude unrelated user changes. Staging and committing remain the user's responsibility unless explicitly delegated.

## Mandatory Completion Summary

At implementation handoff, report the following concisely. State that Git/GitHub delivery steps remain with the user, and never claim unverified CI, merge, push, issue closure, or project-card completion. If delivery is explicitly delegated, update the report after those steps are verified.

- **Why:** product/business reason.
- **What:** endpoints, behavior, and key decisions.
- **How:** approach, patterns, and non-obvious choices.
- **Validation:** exact checks/results and remaining limitations.
- **Modified files:** every created/changed file with a one-line description.

These rules are mandatory for all contributors and agents.
