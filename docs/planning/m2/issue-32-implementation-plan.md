# Issue #32 — authorized client management API

Status: proposed implementation plan, 2026-12-24. Sources: [issue #32](https://github.com/ktul15/document-collection-saas/issues/32), [M2 plan](implementation-plan.md), [handoff](handoff.md), product specification (especially sections 4, FR-03, 10–12, 14–17), and current schema, authorization, organization services and API documentation. Planning only; no implementation, database operations or delivery actions are performed.

## Purpose and current foundation

Give owners/staff a persisted customer directory while ensuring contacts can access only their own active business. Archiving preserves firm history while stopping client access and future activity; reactivation must never undo membership revocation.

Current local dev already includes #31's workspace resolver, usable-membership predicate, session checks, Origin/CSRF middleware, organization mutation serialization and contact revocation. Client metadata, archivedAt, same-tenant foreign keys and a tenant/archive/name index exist from #29. Audit events currently support auth/settings/revocation actions; client producers still need explicit schemas. Client routes and invitation producers do not exist. No migration or dependency change is expected; reassess against updated dev before coding.

Implementation prerequisite: confirm #31 is completed, update dev, create `feature/32-client-management-api`, and move the issue's project card In Progress. Planning alone leaves implementation tracking unchanged. Preserve unrelated `docs/study-guide.md`; no staging or commit is part of this planning task.

## Proposed HTTP contract

All endpoints use `/api/v1/organizations/:orgId/clients` as prefix `C`. Resolve organization membership from the authenticated user on every call. Owner/staff can manage every client in that firm, including archived records. CLIENT is denied directory, contacts and mutations; only its own active detail is readable.

| Endpoint | Behavior |
|---|---|
| GET `C` | OWNER/STAFF list/search; `{items,total,limit,offset}` from one consistent snapshot. |
| POST `C` | OWNER/STAFF create an active client; return 201 `{client}` after commit. No account, membership or invitation is created. |
| GET `C/:clientId` | OWNER/STAFF full metadata for active or archived client. CLIENT gets only its own active safe projection. Return `{client}`. |
| PATCH `C/:clientId` | OWNER/STAFF partial metadata edit, including archived clients; return 200 `{client}`. State is changed only through archive/reactivate. |
| POST `C/:clientId/archive` | OWNER/STAFF archive, returning 200 `{client}`. Repeated archive succeeds without changing archivedAt or adding another audit event. |
| POST `C/:clientId/reactivate` | OWNER/STAFF clear archivedAt, returning 200 `{client}`. Already-active repeat is a no-op. |
| GET `C/:clientId/contacts` | OWNER/STAFF paginated same-client membership directory, including archived clients, to support contact administration without exposing the organization team. |

The contact directory resolves the explicit #31 API/docs handoff: use the existing organization membership DELETE endpoint to revoke contacts. Return membership `{id,status,createdAt,user:{id,displayName,email}}`, with CLIENT role and matching organizationId/clientId predicates. Default to ACTIVE, accept `status=ACTIVE|REVOKED|all`, default limit 20/max 100 and offset 0/max 1000000; order by createdAt then id ascending. Disabled users may remain visible as historical contacts; listing does not confer access. No invitation or membership-reactivation endpoint is added here.

Staff DTO selects id, businessName, referenceCode, contactName, contactEmail, contactPhone, internalNotes, archivedAt, createdAt and updatedAt explicitly. Client-safe DTO selects only id and businessName; do not spread the staff object then remove fields. Internal notes, contact directory and operational metadata must never enter client responses or error payloads. No request totals, due dates or recurring-rule summaries are returned: their M3/M5 tables do not exist. UI unavailable sections belong to #36.

Use existing errors: 401 for invalid/expired/revoked session or disabled account, 422 for malformed UUID/input, 403 for known role denial, and 404 for inaccessible workspace/client or another client's guessed ID. A valid CLIENT requesting another client detail receives 404. Existing CSRF/Origin failures retain their established error contract. All responses retain no-store and safe request IDs; unexpected database errors remain generic.

## Validation and search decisions

- Strict create/edit objects accept only businessName, referenceCode, contactName, contactEmail, contactPhone and internalNotes. Reject organizationId, clientId, membership/role fields, timestamps and archivedAt; reject empty PATCH. Required businessName is trimmed, nonempty, max 160 characters. Creation requires it; PATCH cannot clear it.
- Optional fields are nullable; omission preserves a PATCH value and means NULL on create. Trim optional strings and normalize blanks to NULL. Limits align with schema: reference 80, name 120, email 320, phone 64. Validate nonempty email with the existing email-normalization convention. Cap notes at 4000 characters within the existing 16 KiB JSON body limit; document that byte limit still applies to multibyte payloads. Phone is bounded text, not a speculative international-number parser.
- Reference codes and contact email are metadata, not unique identity or authorization keys. Do not impose new uniqueness or create accounts from contact details.
- List query accepts only `search`, `status=active|archived|all` (default active), `limit` (default 20, 1–100), and `offset` (default 0, 0–1000000). Trim search and bound to 160 characters; empty means no search. Reject arrays, repeated keys, unknown fields and invalid numeric strings.
- Search is case-insensitive literal substring matching across businessName/referenceCode only. Escape SQL LIKE wildcards/backslashes if needed by the chosen Prisma/PostgreSQL implementation and verify literal `%`/`_` behavior. Parameterize all values. Use fixed businessName ascending then id ascending ordering; no browser-provided SQL/sort fields. Row and count predicates must be identical and tenant-scoped. Offset pages have stable tie-breaking, not a guarantee against shifts between separate requests during concurrent inserts/edits.
- Archive/reactivate accept no body or an empty object only. POST/PATCH use existing JSON media-type rules where a body is required. Every mutation uses exact Origin and authenticated session-bound CSRF proof.

## Persistence, locking and archive policy

Keep thin routes, strict schemas, a client service orchestrating transactions, and a store containing scoped queries/explicit selects. Share the app's existing auth-security instance; do not apply session lookup globally to health or unknown routes. Reuse `resolveWorkspace`, `assertSession`, `lockUsers` and `lockOrganization`; extract narrowly shared helpers only when necessary, avoiding a generic repository framework.

Reads use RepeatableRead transactions with fresh session/workspace checks. Each client query includes organizationId; CLIENT detail additionally includes scope.clientId and archivedAt NULL in the resource predicate. The contact directory first proves the tenant-scoped client exists. A read snapshot already in flight may finish after archive; every call starting after committed archive is denied for a contact. This matches #31 and does not promise cancellation of responses already authorized.

Mutations use short ReadCommitted transactions: initial session/scope/capability and scoped target checks reject known denials; acquire actor User then Organization locks; recheck session expiry/revocation/account status and current membership after waiting; reread the tenant-scoped target, then write and audit atomically. Follow the established global order: sorted User → Organization → Client if needed → sorted Membership. Organization serialization suffices for current client writers; do not introduce inverse locks or external I/O inside transactions. Create also rechecks permission after locks. Use tenant-scoped conditional updates and inspect affected-row counts.

Archive sets archivedAt once and preserves all metadata, memberships and history. Reactivation clears archivedAt only: ACTIVE contacts regain eligible access, REVOKED contacts remain denied, disabled users stay denied, and expired/revoked sessions do not revive. Do not revoke sessions or change membership status on archive. Editing an archived record is administrative maintenance, not new client workflow activity.

Expose a small transaction-aware active-client eligibility helper taking a trusted organization scope and client ID. Future #33 invitation create/reissue/accept and #16 delivery eligibility must recheck active client state under the same coordination contract; M3/M4/M5 request/upload/recurrence/reminder producers must use it too. A standalone early check cannot prevent a race: relevant state writers must acquire ordered locks and recheck before commit. Already-authorized work may finish before archive wins; work ordered after committed archive must fail. No real invitation/send/request blocking can be claimed until those producers exist. Document this integration requirement and test the helper with the real archive path now; #33 supplies real invitation race coverage.

Extend audit schemas with `client.created`, `client.updated`, `client.archived`, `client.reactivated`, entityType CLIENT and the same-tenant entity UUID. Use empty metadata for creation/state transitions; updates carry only a fixed allowlist of changed-field booleans. Never snapshot names, email, phone, reference or notes. No-op PATCH/state transitions produce no event. Audit failure must roll back the entire client change.

## Implementation sequence and affected files

1. Add `apps/api/src/modules/clients/client-schema.ts`, `client-store.ts`, `client-service.ts`, `routes.ts`: validation, DTOs, directory/detail/contacts, transactional mutations and active-client helper.
2. Extend `apps/api/src/modules/audit/audit-events.ts` with client action schemas and sanitized metadata. Reuse the existing audit writer.
3. Wire service/routes through `apps/api/src/app.ts` and `server.ts`; adjust every affected createApp fixture/call site. Reuse existing organization/auth helpers, changing their location only if a clear shared boundary warrants it. Preserve health and auth behavior.
4. Add `apps/api/tests/clients.test.ts` and focused schema/audit assertions; add `apps/api/tests/integration/clients.test.ts` and reuse existing support HTTP/database orchestration. Update affected composition fixtures and audit tests.
5. Update `docs/api.md`, `docs/architecture.md`, `docs/testing/README.md`, `docs/implementation-checklist.md` and README with delivered behavior and future producer obligations. Add `docs/planning/m2/validation-issue-32.md` for actual results when implementation occurs.

No generated-client edits, frontend, SMTP, worker, new package or migration is planned. If implementation reveals a genuine index/constraint need, justify an additive reviewed migration and upgrade/constraint tests; never edit applied migrations. The issue's three-hour estimate is a planning assumption, not a reason to omit isolation/concurrency cases; contact-directory integration may warrant re-estimation.

## Acceptance and validation

Use synthetic fixtures: two firms with similar client names, at least two clients per relevant firm, owner/staff/multiple contacts, archived clients, revoked contacts, disabled users and a multi-workspace user.

| Area | Required evidence |
|---|---|
| Real CRUD | Create persists across requests; edit/null clearing/omission works; archive/reactivate preserve IDs/history; no hard delete route; archived metadata remains staff-editable. |
| Validation/transport | Every field boundary, whitespace/null semantics, invalid email, empty/unknown body, malformed UUID/query, pagination bounds, arrays, wildcard literals, unsupported media type and absent/bad Origin/CSRF. No-store and generic failure responses. |
| Tenant and role scope | Owner/staff permitted across own clients, including archived; client denied list/contacts/mutations; own safe detail works; other client/firm guessed IDs return 404; list/search/count/contact results never cross scope; injection-like input stays data. |
| Projection | Exact client-safe keys; internal notes/contact metadata excluded; staff notes remain visible to authorized staff; membership directory contains only contacts for that tenant/client. |
| Pagination | Default/max size, active/archive/all, empty search/results, duplicate names and stable UUID tie-breaker; matching count/filter snapshot. |
| Lifecycle | Existing client session loses scope and `/auth/me` workspace after archive; other workspace remains usable; reactivation restores only ACTIVE contacts; archived contact revocation still works; no session/account resurrection. |
| Audit atomicity | Correct tenant/actor/entity and allowlisted metadata; one event per actual transition; unchanged PATCH no event; trigger-induced audit insert failure rolls back create/edit/archive/reactivate. |
| Races | Both orderings of archive vs active-client state mutation using the shared helper/locks; duplicate archives/reactivations yield only actual transition events; archive vs edit preserves serialized final state; actor revocation/logout/session expiry while mutation waits is rechecked. Use barriers and observed lock contention with bounded timeouts, not timing sleeps. |
| Regression | Existing organization authorization/contact revocation, auth/session/audit suites and registration browser smoke continue to pass. Real invitation, request/file and worker races remain explicit later-issue gates. |

Before any database operation read `docs/development/local-postgresql.md`, `docs/development/prisma.md` and `docs/testing/README.md`. Use only marked test resources and the existing exclusive runner; never reset development data.

With Node 24.21.0/npm 11.19.0 run `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run build`, `npm run format:check`, `git diff --check`, `npm run prisma:validate`, `npm run prisma:generate`, `npm run db:prepare-tests`, `npm run test:integration`, and the existing Chromium regression via `npm run test:browser:install` then `npm run test:e2e`. There is no new browser workflow in this API issue. Record exact commands/results/limitations in the validation record; planning does not claim these tests passed.

## Review and delivery gates

Before any implementation commit, run the mandatory senior-code-reviewer agent on every changed file, list all findings/suggestions, and ask the user which fixes to apply before staging/commit, as required by repository AGENTS.md. Keep unrelated files out of the commit. Use a Conventional Commit with `Closes #32` in its body; inspect actual PR CI and merge passing feature work into dev, push dev, close #32 identifying the branch/dev merge target, and move the project card Done. No main promotion or deployment is included.

After delivery provide the required why/what/how, exact validation/limitations, and every created/modified file with a one-line description. This plan alone neither completes nor closes #32.
