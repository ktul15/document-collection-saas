## Goal

Connect authentication and workspace UI. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 9. Requires: #31 (Enforce workspace roles and membership revocation); #33 (Implement staff and client invitation lifecycle); #34 (Implement configured password reset)

## Estimate

Specification allocation: 1 hours within the original 18-hour M2 target. Working estimate: 3 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Replace login/portal previews with real session-aware routes. Connect registration session, login/logout, me bootstrap, accessible workspace switcher, invitation acceptance and configured reset screens. Use credentialed transport/CSRF contract and refresh cached identity on mutation/401/403. Multi-workspace selection is validated server-side; client landing exposes only safe account context until requests exist.

## Expected files

apps/web/src/app/; apps/web/src/api/; apps/web/src/features/auth/; apps/web/src/components/; apps/web/tests/. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Browser reload retains session; logout clears cached private data. Revoked/archived access stops without stale UI granting actions. Loading/error/empty/unauthorized states, keyboard focus, labels, field/server errors and pending-submit controls work at mobile widths. Tokens are removed from navigation history and excluded from referrers; no bearer token storage in localStorage.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Route guards improve UX but server remains authoritative. Do not show public client signup or unsanitized token-bearing error text. Recheck workspace permission after switching.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Client request portal and upload/review screens (M3/M4); dashboard metrics.

## Delivery workflow

Start `feature/35-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #35` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
