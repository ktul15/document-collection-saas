# Document Collection SaaS

A multi-tenant document collection and review application for small bookkeeping and accounting firms.

**Status:** Planning; application implementation has not started.

## Planned stack

React/Vite, strict TypeScript, Express, PostgreSQL/Prisma, private S3-compatible storage (MinIO locally), and SMTP (Mailpit locally). A separate Node worker handles recurring requests and notifications.

## Project documentation

- [Product and engineering specification](document-collection-saas-spec.md)
- [Architecture baseline](docs/architecture.md)
- [Implementation checklist](docs/implementation-checklist.md)
- [M1 implementation plan](docs/planning/m1/implementation-plan.md)
- [M1 issue manifest](docs/planning/m1/issues.json)
- [M1 Kanban board](https://github.com/users/ktul15/projects/17/views/1) (project owner access required)
- [GitHub issues](https://github.com/ktul15/document-collection-saas/issues)
- [M1 milestone](https://github.com/ktul15/document-collection-saas/milestone/1)

M1 contains ten tasks with an 18-hour planning budget. Each issue includes dependencies, scope, acceptance criteria, and verification steps. Build and development commands will be added with workspace scaffolding.

## Demo data

Use fictional organizations and synthetic documents only. Do not commit credentials or real financial records.
