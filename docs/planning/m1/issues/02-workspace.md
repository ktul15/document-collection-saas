## Goal

Scaffold the strict TypeScript workspace and quality scripts.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

2 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/1

## Expected files

package.json; package-lock.json; apps/web/; apps/api/; tsconfig files; ESLint/formatter configuration; .gitignore

## Scope

- Create npm workspaces for web and API; introduce packages/shared only for schemas/types actually shared.
- Pin compatible stable dependencies and the supported Node/npm toolchain; commit the lockfile.
- Configure strict TypeScript, linting, formatting, and root dev/build/lint/typecheck/test scripts.
- Separate Express app construction from process startup so integration tests can import the app.

## Acceptance criteria

- [ ] A clean lockfile install succeeds.
- [ ] Web and API compile; root scripts invoke each intended workspace and fail on failures.
- [ ] Generated output, local environment files, dependency directories, and service data are ignored.

## Verification

Run npm ci, npm run lint, npm run typecheck, and npm run build; record exact tool versions and results.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
