## Goal

Record M1 architecture and implementation boundaries.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

1 hour; planning target, not a guarantee.

## Dependencies

None; first implementation task.

## Expected files

docs/architecture.md; docs/decisions/; docs/implementation-checklist.md

## Scope

- Record React/Vite, Express, strict TypeScript, PostgreSQL/Prisma, npm workspaces, private object storage, and separate API/worker processes.
- Document tenant-aware relational design, opaque server-side session direction, and SQL migration ownership.
- Define M1 auth as atomic owner registration and password hashing; full login/logout/session lifecycle, membership administration, and invitations remain M2.
- Record a staged schema approach: identity and tenancy in M1; feature tables introduced with their milestones. Preserve the complete logical model as the design target.

## Acceptance criteria

- [ ] Architecture explains runtime boundaries and request authorization direction.
- [ ] Checklist maps M1 tasks and makes deferred M2–M6 behavior explicit.
- [ ] Record that issue #11 already resolved the earlier AGENTS.md MongoDB discrepancy in favor of PostgreSQL; do not change AGENTS.md in issue #1.

## Verification

Review decisions against specification sections 1, 4, 9, 10, and 17; verify no feature is claimed implemented.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
