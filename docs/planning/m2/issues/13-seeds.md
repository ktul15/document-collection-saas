## Goal

Add guarded synthetic M2 demo seeds. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 13. Requires: #33 (Implement staff and client invitation lifecycle); #34 (Implement configured password reset); #32 (Deliver authorized client management API)

## Estimate

Specification allocation: 0.75 hours within the original 18-hour M2 target. Working estimate: 1.5 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Add explicit guarded demo seed/reset commands using the existing marked-target safety approach. Seed two fictional organizations with similar client names, owners/staff, two contacts in one tenant and multi-workspace account, active/revoked/archived memberships and sanitized audit history. Define repeat/reseed behavior and demo-only password provisioning; block production, unknown or unmarked targets.

## Expected files

apps/api/prisma/seed.ts; infra/postgres/; package.json; docs/development/; README.md; apps/api/tests/. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Two runs yield documented deterministic data without duplicates or effects outside the marked demo target. No SMTP to external recipients and no live bearer tokens seeded. Automated guard tests prove refusal for production/unmarked/foreign resources. Document login accounts as demo-only; keep real credentials out of commits.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Never reset a target based only on its name or NODE_ENV. Validate host/database/role/marker and exact destructive confirmation per existing helper. Use synthetic reserved-domain addresses.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Templates/requests/files/rules and full lifecycle seeds added with M3–M5; no storage setup or real financial documents.

## Delivery workflow

Start `feature/37-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #37` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
