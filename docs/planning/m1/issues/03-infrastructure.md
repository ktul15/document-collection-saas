## Goal

Add reproducible local PostgreSQL, MinIO, and Mailpit services.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

1.5 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/2

## Expected files

docker-compose.yml; infra/; .env.example

## Scope

- Configure PostgreSQL with persistent storage and a health check, plus MinIO and Mailpit.
- Provision a private local bucket through repeatable initialization; use local-only placeholder credentials.
- Expose required ports deliberately and document safe stop/start versus destructive reset behavior.

## Acceptance criteria

- [ ] Compose validates and required services become ready.
- [ ] Database accepts a local connection, bucket is private, and mail sink is reachable.
- [ ] Service restarts preserve data; destructive reset is explicitly separate.

## Verification

Run docker compose config, start services, inspect health, and check PostgreSQL connectivity and private bucket access; report unavailable Docker checks honestly.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
