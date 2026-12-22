# ADR 0002: Tenant-aware relational integrity

**Status:** Accepted design; implementation pending.  
**Source:** Specification sections 4, 7, and 10; issue #1.

## Context

Global users can belong to several firms. Each firm's clients, requests, and files must remain isolated, even under guessed IDs or concurrent mutations.

## Decision

Use PostgreSQL with UUID primary keys and a non-null `organization_id` on tenant tables. Enforce unique normalized user email and unique `(organization_id, user_id)` membership. Add unique `(organization_id, id)` parent keys where required for composite foreign keys; a future `(organization_id, client_id)` reference must target a client in that organization.

Preserve the resource chain: request belongs to client, item belongs to request, submission belongs to the actual item/request/client, and current submission belongs to the same item. Enforce consistency through suitable composite constraints and transactions as those tables arrive. A client membership must refer to its organization's client; owner/staff memberships do not acquire client scope from browser input.

Authorization remains an explicit API/domain responsibility: resolve the authenticated user and active membership, validate role, and scope queries by organization and, for clients, client ID. Workers also use explicit tenant context and current eligibility. Database structure alone does not authorize reads or writes.

## Consequences

Composite keys require additional unique indexes and careful migrations, but catch cross-tenant references at persistence boundaries. Archive business entities and restrict destructive deletion of history. Test both structural constraint failures and denied API access. Initial identity constraints arrive in #5; client-scoped authorization and cross-tenant integration tests arrive in M2, with workflow-specific regressions in M3–M6.

## Validation

This issue reviews the design only. Later integration tests must try duplicate memberships, invalid/cross-tenant references, and unrelated organization/client access against real PostgreSQL. No isolation guarantee is claimed implemented yet.
