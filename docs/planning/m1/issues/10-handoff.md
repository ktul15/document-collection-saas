## Goal

Document clean setup and verify the M1 exit checklist.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

2 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/3
- https://github.com/ktul15/document-collection-saas/issues/4
- https://github.com/ktul15/document-collection-saas/issues/5
- https://github.com/ktul15/document-collection-saas/issues/6
- https://github.com/ktul15/document-collection-saas/issues/7
- https://github.com/ktul15/document-collection-saas/issues/8
- https://github.com/ktul15/document-collection-saas/issues/9

## Expected files

README.md; docs/architecture.md; docs/api.md; docs/data-model.md; docs/implementation-checklist.md

## Scope

- Document prerequisites, installation, env setup, native/local PostgreSQL startup, migrations, API/web/worker startup, tests, builds, and clean shutdown.
- Verify a clean checkout using synthetic registration data and record exact commands/results.
- Explain current working behavior, M2 handoff, known limitations, and unavailable validations.
- Confirm M1 architecture decisions and issue/checklist state reflect implementation evidence.

## Acceptance criteria

- [ ] A new developer can start native/local PostgreSQL and the application from documented commands without Docker; SMTP/storage setup remains explicitly deferred to M2/M4.
- [ ] Build, lint, typecheck, unit/integration tests, and registration smoke have recorded results.
- [ ] M1 exit condition (build starts and tests run) is satisfied with no unreported failures.
- [ ] Full sessions, invitations, client management, uploads, recurrence, and production readiness are not marked complete.

## Verification

Follow README from a clean checkout/database; record evidence, unresolved blockers, and CI results before closing M1.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
