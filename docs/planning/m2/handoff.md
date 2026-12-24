# M2 handoff — identity and client access

M1 provides atomic owner registration, four identity/tenancy tables, responsive public pages, explicit migrations, a bounded shared Prisma/pg pool, safe API configuration/errors, idle worker startup, and real database/browser checks. It does not establish a session or expose authorized business workflows. M1 exit evidence is in [the clean-checkout record](../m1/validation-issue-10.md); the specification remains authoritative.

## Recommended sequence

1. **Sessions and current identity:** Implement login/logout, session establishment after registration, current-user/workspace lookup, token hashing/rotation, expiry, revocation, disabled-account checks and production cookie settings. Reuse established password hashing and the session model; never expose hashes/tokens in logs. Add verified Origin plus suitable CSRF-token protection for cookie-authenticated mutations. Keep registration's explicit duplicate-email behavior documented.
2. **Membership authorization:** Resolve active membership server-side on each scoped call, select the organization from validated context, enforce owner/staff policies and last-owner protection, and deny cross-tenant resources safely. Browser role/org IDs never grant permission. Route/layout previews currently provide no authorization.
3. **Client persistence and access:** Add clients and their organization-aware keys. Introduce CLIENT role and a required same-organization client relation together; the current enum deliberately allows only OWNER/STAFF. Add reviewed migrations and active/archive policies before client-facing routes.
4. **Invitations and configured reset:** Persist expiring, hashed, single-use tokens; verify matching email/organization/client, consume atomically, and implement revocation. Existing users authenticate as the invited email. Public client self-registration remains prohibited. Include password reset when delivery is configured and corresponding session invalidation.
5. **Durable email foundation:** Complete [issue #16](https://github.com/ktul15/document-collection-saas/issues/16) with the invitation/reset features: native SMTP sink, transactional enqueue with unique event keys, leased/token-guarded claims, bounded retries, expired-claim recovery and eligibility rechecks. Send outside the transaction; never log token-bearing bodies. The current worker is idle, not a queue processor. Do not defer required invitation delivery until M5.
6. **Acceptance and UI:** Replace only supported placeholders with real session/workspace/client flows. Add synthetic multi-tenant seeds and real API/browser tests for session rotation/logout/expiry, membership revocation, role boundaries, matching-client scope, invitation expiry/reuse and durable-delivery failure/recovery.

Steps overlap where needed: client-contact invitations depend on the same-tenant client schema, and invitation/reset acceptance depends on working delivery. Do not expose business routes before server authorization exists.

## Preserve existing boundaries

- Feature branches originate from current dev; mandatory review/user selection still precedes staging. Do not promote dev to main or deploy without the relevant authorization.
- Add migrations rather than editing the applied initial SQL. Keep CLIENT constraints, session behavior and DTOs aligned with server enforcement; the full data model is a staged target.
- Preserve guarded test targets, restricted roles and exclusive lifecycle. Add genuine tenant/session acceptance; existing M1 constraint and registration checks do not prove tenant isolation.
- Revisit the per-process registration limiter/concurrency cap and deliberate proxy configuration before multi-instance hosting. No production load, backups, financial-file security or compliance guarantee exists.
- [M4 private storage — #17](https://github.com/ktul15/document-collection-saas/issues/17) remains required before uploads/downloads. M3 introduces templates/requests; M4 completes the manual lifecycle; M5 introduces recurrence/reminders. No SMTP/storage secrets are needed merely to start M1.

No M2 feature is implemented by this handoff. The [detailed M2 plan](implementation-plan.md) and [issue #28 implementation plan](issue-28-implementation-plan.md) now define the next work; begin implementation only from an updated dev feature branch. Owner-only organization audit access is recorded in [ADR 0006](../../decisions/0006-organization-audit-access.md).

## Issue #16 implementation handoff

The durable email foundation now has native sink lifecycle, encrypted tenant/account queue lanes and a leased worker; see [email guide](../../development/email.md) and the issue validation record for actual evidence. #33 must add invitation source constraints/eligibility registration; #34 must implement reset lifecycle against the minimal PasswordResetToken anchor and register account eligibility. No real invitation/reset routes are delivered by #16, and default handlers fail unsupported events closed.
