## Goal

Implement staff and client invitation lifecycle. Part of M2 (specification sections 4, 6, 8, 10–12, 14–17); planning tracker #27.

## Dependencies and order

Order 7. Requires: #31 (Enforce workspace roles and membership revocation); #32 (Deliver authorized client management API); #16 (Set up local SMTP sink and durable invitation/reset delivery)

## Estimate

Specification allocation: 2.25 hours within the original 18-hour M2 target. Working estimate: 4.5 hours including focused tests/docs. These are effort estimates, not deadlines or guarantees; review/CI delays may add time. Do not drop required security or delivery to fit the target.

## Scope

Add expiring hashed single-use invitations with same-tenant role/client constraints. Owner invites STAFF; owner/staff invite CLIENT contacts. Implement scoped list/create/revoke and POST /invitations/accept. Existing user must authenticate with exact normalized invited email; new user sets name/password via invitation flow. Creation/reissue atomically persists the invitation, creation audit and email job. Acceptance is a separate transaction: create/reactivate compatible membership (and new User when applicable), consume invitation, audit acceptance and create/rotate the session. Acceptance does not enqueue the invitation-creation email; set the session cookie only after commit. Reject incompatible existing membership instead of silently changing roles/client. Reissue explicitly revokes prior pending invitation and uses a fresh logical event key/token.

## Expected files

apps/api/prisma/; apps/api/src/modules/invitations/; apps/api/src/modules/auth/; apps/api/tests/; docs/api.md. Paths are anticipated; add focused test files and update the root lockfile only if dependencies change. Generated Prisma client is regenerated, never edited.

## Acceptance criteria

- [ ] Expiry, revoked/used tokens, wrong email, disabled accounts, archived/foreign client and role escalation are denied. Concurrent accept consumes once and creates one membership; accept/revoke races have one coherent outcome. No public client registration. Mail API failure does not roll back previously committed enqueue; enqueue/DB failure rolls back invitation. Revoke cancels eligibility of unsent mail. Acceptance rotates/establishes session only after successful transaction. Test rollback of creation/reissue across invitation/audit/job and rollback of acceptance across membership/token consumption/audit/session independently.
- [ ] Real backend persistence, safe error handling and relevant negative/concurrent tests pass; API/setup documentation reflects delivered behavior.

## Security considerations

Use established secure token generation and hash-only validation; encrypted mail payload via #16. No token in query logs, referrers or analytics; safe app-origin links, rate limits, CSRF and generic public invalid-token responses.

## Verification commands and manual checks

Run from repository root with Node 24.21.0/npm 11.19.0: `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`. For persistence changes: `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`; read docs/development/prisma.md and docs/development/local-postgresql.md before operations, using only marked test resources. For browser workflows: `npm run test:browser:install` then `npm run test:e2e`, following docs/testing/README.md. Run the task-specific acceptance cases above; native sink capture applies to #16 and its invitation/reset producers. New guarded seed/mail commands must be documented with their implementation; none are claimed to exist today. Record actual results and inspect the actual PR CI run before merging.

## Explicitly deferred

Bulk invitations, owner invites/ownership transfer, role reassignment and unlimited resend automation.

## Delivery workflow

Start `feature/33-<short-description>` from up-to-date dev; move the project card to In Progress. Mandatory senior-code-reviewer review of every changed file and user fix selection precede staging/commit. Include `Closes #33` in commit body. Merge only passing work into dev, push dev, close issue identifying branch/target, then mark Done with evidence. No main promotion or M2 implementation is authorized by planning issue #27.
