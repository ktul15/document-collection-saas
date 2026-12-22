## Goal

Implement transactional owner registration and password hashing.

Part of M1 — Foundation and authentication groundwork (specification section 17).

## Estimate

2 hours; planning target, not a guarantee.

## Dependencies

- https://github.com/ktul15/document-collection-saas/issues/4
- https://github.com/ktul15/document-collection-saas/issues/5

## Expected files

apps/api/src/modules/auth/; apps/api/src/modules/orgs/; shared registration schema if used; docs/api.md

## Scope

- Implement POST /api/v1/auth/register with validated name, normalized email, password, and organization name.
- Hash passwords using an established Argon2id or bcrypt library and documented parameters.
- Create user, organization, and owner membership in one transaction; return safe response fields and consistent duplicate-email errors.
- Do not issue a session in M1; document this endpoint increment as incomplete onboarding until M2 adds session establishment.
- Apply authentication endpoint rate limits and exclude passwords/hashes from responses and logs.

## Acceptance criteria

- [ ] Successful registration persists exactly one linked owner/workspace/user set.
- [ ] Invalid input and duplicate email return documented errors without partial records.
- [ ] Rollback failure scenario leaves no orphan user or organization.
- [ ] Password is hashed and never returned; onboarding/session completion remains explicitly unchecked.

## Verification

Run Supertest integration tests against PostgreSQL for success, validation, duplicate email, rollback, safe response fields, and password verification.

## Completion evidence

Link the implementation PR, list exact checks and results, and document remaining limitations before moving this task to Done.
