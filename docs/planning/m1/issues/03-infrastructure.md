## Goal

Set up local PostgreSQL and development configuration without requiring Docker.

Part of M1 — Foundation and authentication groundwork (specification section 17). Scope revised by the user-approved Docker deferral tracked in issue #15. Implementation evidence is recorded in docs/planning/m1/validation-issue-3.md; final review and merge are required before completion.

## Estimate

1.5 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/2

## Expected files

.env.example; docs/development/local-postgresql.md; README.md; AGENTS.md; package.json; narrowly scoped lifecycle support and safety tests under infra/postgres/; planning/validation records.

## Scope

- Inspect existing native/local PostgreSQL and client tooling before selecting a supported installation/version. Document reproducible setup without Docker; do not disrupt unrelated installations or databases.
- Configure a project-specific development database and role with local-only connectivity and safe development credentials; keep actual secrets in ignored environment files.
- Add .env.example placeholders and documented database connection checks. Application environment loading/validation and readiness belong to #4; Prisma schema/migrations belong to #5.
- Verify authenticated SQL access and restart persistence using synthetic data. Document normal startup/shutdown separately from an explicit local-only guarded destructive reset.
- Defer local SMTP sink/durable delivery to M2 and private object storage setup to M4; track those requirements in [M2 issue #16](https://github.com/ktul15/document-collection-saas/issues/16) and [M4 issue #17](https://github.com/ktul15/document-collection-saas/issues/17). Docker/Compose is deferred and no Compose file is required.

## Acceptance criteria

- [ ] Native/local PostgreSQL setup is reproducible without Docker and the configured instance becomes ready.
- [ ] A local client authenticates to the project development database and executes SQL successfully.
- [ ] Synthetic project data survives a documented service restart; unrelated databases remain untouched.
- [ ] .env.example has safe placeholders; actual environment files and service data remain untracked.
- [ ] Startup, shutdown, connection troubleshooting, and a separate guarded destructive reset are documented.
- [ ] SMTP/storage deferrals and the #4/#5 handoff are explicit; no unimplemented service is claimed ready.

## Verification

Record selected PostgreSQL/client versions and exact installation or existing-instance setup, readiness, authenticated SQL, restart/persistence, ignore-rule, and documentation checks. Use only synthetic project data; report unavailable checks and leave their acceptance criteria incomplete.

## Completion evidence

Link the implementation PR, list exact checks/results and remaining limitations before moving this issue to Done. Changing this plan alone does not complete issue #3.
