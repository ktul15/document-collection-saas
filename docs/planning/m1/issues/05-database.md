## Goal

Create identity and tenancy schema with reviewed PostgreSQL migrations.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

2.5 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/1
- https://github.com/ktul15/document-collection-saas/issues/2
- https://github.com/ktul15/document-collection-saas/issues/3

## Expected files

apps/api/prisma/schema.prisma; apps/api/prisma/migrations/; apps/api/src/infrastructure/database/; docs/data-model.md

## Scope

- Model users, organizations, memberships, and sessions with UUID keys and timestamptz timestamps.
- Enforce unique normalized email, unique organization/user membership, foreign keys, required fields, valid roles/statuses, and expiry indexes.
- Define tenant-aware composite-key conventions for future client/request relations; do not add unused business tables now.
- Commit reviewed migrations and Prisma generation/migration commands; document SQL naming and deletion restrictions.
- Design session token hashing and expiry fields for M2 without implementing session endpoints.

## Acceptance criteria

- [ ] Committed migrations apply to a fresh PostgreSQL database and survive a no-op reapplication.
- [ ] Database rejects duplicate normalized emails, duplicate memberships, and invalid references.
- [ ] Data model identifies existing tables and future milestone tables distinctly.

## Verification

Run migration and Prisma client generation commands; execute PostgreSQL integration tests for constraints and transactional rollback.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
