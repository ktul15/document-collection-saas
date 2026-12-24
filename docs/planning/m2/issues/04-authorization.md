## Goal

Enforce workspace roles and membership revocation. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 4. Requires: #30 (Introduce security-action audit persistence)

## Estimate

Specification allocation: 1.5 hours within the original 18-hour M2 target. Working estimate: 4 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Implement GET/PATCH /organizations/:orgId, GET /members and DELETE /members/:id. Resolve active membership from authenticated identity on every call. Owner-only workspace settings and staff/team administration; owner can revoke staff, owner/staff can revoke client contacts. Validate IANA timezone and reminder preferences. Protect the last owner; omit ownership transfer and role editing. Exclude archived client memberships from usable workspace access.

## Expected files

apps/api/src/modules/orgs/; apps/api/src/middleware/; apps/api/tests/; docs/api.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Changing browser org/role/client IDs never grants access. Revocation takes effect on the next call using an existing session; other valid workspace memberships remain usable. Staff/client cannot change settings or revoke staff. Last-owner deletion fails under concurrency. Same-organization staff have access to all clients; client-scoped DTOs omit internal notes/contact directory.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Validate route IDs, recheck actor and target status transactionally where mutation races matter, whitelist writable fields, use 404 for inaccessible resources and 403 for known role denials. Record membership/security changes through audit writer.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Ownership transfer, custom permissions and per-client staff assignment.

## Delivery workflow

Start `feature/31-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #31` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
