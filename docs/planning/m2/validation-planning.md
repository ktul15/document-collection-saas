# M2 planning validation — issue #27

Planning only; reviewed on 2026-12-24. No M2 features or runtime test results are claimed by the plan.

## Review and user selection

The senior-code-reviewer reviewed every new planning file, then separately reviewed the detailed issue #28 plan. The user selected **all six fixes** and approved **owner-only organization audit history** on 2026-12-24 ("apply all fixes and close #27"). The selected resolutions are:

1. Global reset delivery uses accountNotificationJobs, one logical job per reset issuance independent of zero/multiple memberships. Tenant invitation jobs retain non-null organizationId. Both lanes use bounded lease/token acknowledgment semantics.
2. Login and reset coordinate through the same User-row lock and credential revalidation; synchronized real database tests cover both orderings.
3. Invitation creation/reissue atomically writes invitation/audit/email job; acceptance separately writes membership/consumption/audit/session and only then sets the cookie.
4. Former combined #36 becomes client UI (#36), team/settings UI (#39) and audit API/UI (#40). Final acceptance depends on all three; estimates are recomputed to 18-hour target / 42-hour working estimate across 14 tasks.
5. Issue #28 includes isolated generated CSRF test secrets in browser/integration runners and relevant CI API process configuration, without a developer .env or insecure production fallback.
6. Registration maps only normalized-email unique violations to duplicate-email errors; session insertion failures roll back without falsely blaming email.

ADR 0006 records owner-only organization audit history; the specification role table is corrected to match FR-12. Staff request-level activity remains M3/M4. No runtime authorization is implemented by this decision.

## Local checks

- Inspected AGENTS.md, specification, M2 handoff, session ADR, schema and implemented registration/app/worker/UI and test-process code.
- `git pull --ff-only origin dev` before branch creation: already up to date at PR #26 merge `2a8afde`; initial working tree was clean. Final remote-head inspection found dev still at `2a8afde` before planning completion.
- `node --version`: v24.21.0. `npm --version`: 11.19.0.
- `python3 /tmp/validate-m2-final.py`: passed 14 unique tasks, ordered acyclic dependencies, local links/fences/JSON, required sections, manifest/body matching, target 18h / working 42h, preserved #16/excluded #17 and approved owner-only specification. Temporary assertion script performs no repository or database mutations.
- `git diff --check`: passed for tracked modifications; the assertion script separately checks new planning files for whitespace/final newlines because unstaged new files do not appear in a normal diff.
- `npm run format:check`: passed. Docs/specification are excluded from repository Prettier configuration and were checked separately above.

## GitHub reconciliation and completion gate

Initial gh CLI inspection covered all existing issues/milestones and Project 17 fields/cards/views. Closed M1 remains unchanged. M2 milestone #2 has no due date. Reuse #16, leave #17 outside M2, and add #39/#40 after approved splitting. All implementation cards remain Todo, while planning #27 advances through review and completion. Existing view 1 remains unfiltered BOARD_LAYOUT (named M1 Kanban), so it includes all M2 cards without a new board.

Final GitHub readback passed: 14 open milestone issues; every remote body exactly matches its local snapshot; all 14 cards are Todo with matching working estimates and recorded IDs; milestone #2 is open with no deadline; existing board remains unfiltered; #17 remains open without a milestone; #27 is In Progress. Final senior-code-reviewer review covered all 22 changed/new files and reported **no findings**; all six user-selected fixes and the approved audit-access decision were confirmed before staging. Feature PR and actual CI results must be inspected before the feature is merged into dev and pushed. Close #27 only after merge/push, with a branch/target comment and Done project card; GitHub issue/PR state records the final merge SHA. Do not close M2 implementation issues or milestone #2.

Local runtime unit/database/browser tests are not needed for this documentation-only change and were not executed locally. The feature PR will exercise the existing CI workflow; report its actual result separately. No local SMTP installed, database touched, seeds run, M2 application code implemented, migration applied or external deployment performed by this planning work.


## Planning outcome and modified-file inventory

**Why:** Establish a reviewable, ordered M2 delivery path before authentication and tenant/client access implementation starts.

**What:** Fourteen independently deliverable issues, preserved SMTP issue #16, owner-only organization audit decision, detailed issue #28 plan, dependencies/acceptance/security/testing/deferrals, and explicit 18-hour target versus 42-hour working estimate. No application endpoints or migrations are implemented.

**How:** Inspect the existing code/specification and gh CLI tracking; keep task metadata and local issue snapshots synchronized, preserve the existing unfiltered Kanban view, and reconcile selected security review fixes before committing on the planning feature branch.

Every created/changed repository file in this planning change:

- `document-collection-saas-spec.md`: clarify owner-only organization audit access and global account-reset delivery ownership.
- `docs/decisions/0006-organization-audit-access.md`: record the approved owner-only audit-history decision and validation requirements.
- `docs/planning/m2/handoff.md`: link the completed detailed plans and audit-access ADR.
- `docs/planning/m2/implementation-plan.md`: record M2 scope, ordered deliverables, dependencies, estimates, security decisions and exit gates.
- `docs/planning/m2/issue-28-implementation-plan.md`: define session/API/CSRF contracts, six implementation steps, expected files and regression cases.
- `docs/planning/m2/github-resources.json`: record milestone/project/board identifiers and final 14-task estimates.
- `docs/planning/m2/issues.json`: store synchronized task metadata, issue links, dependencies and project card IDs.
- `docs/planning/m2/validation-planning.md`: record review selection, checks, limitations and this file inventory.
- `docs/planning/m2/issues/01-sessions.md`: define #28 session/authenticated registration scope and security checks.
- `docs/planning/m2/issues/02-client-schema.md`: define #29 client-aware membership constraints and migration tests.
- `docs/planning/m2/issues/03-audit.md`: define #30 sanitized transactional security-audit persistence.
- `docs/planning/m2/issues/04-authorization.md`: define #31 workspace role/membership and revocation policies.
- `docs/planning/m2/issues/05-clients.md`: define #32 authorized client CRUD/search/archive API.
- `docs/planning/m2/issues/06-delivery.md`: preserve/expand #16 native SMTP and durable tenant/account delivery lanes.
- `docs/planning/m2/issues/07-invitations.md`: define #33 invitation creation/acceptance transactions and token checks.
- `docs/planning/m2/issues/08-reset.md`: define #34 global password recovery and login/reset concurrency validation.
- `docs/planning/m2/issues/09-auth-ui.md`: define #35 authentication and accessible workspace UI.
- `docs/planning/m2/issues/10-management-ui.md`: narrow #36 to client/contact management UI.
- `docs/planning/m2/issues/11-team-ui.md`: define #39 owner team and workspace settings UI.
- `docs/planning/m2/issues/12-audit-ui.md`: define #40 owner-only audit history API/UI.
- `docs/planning/m2/issues/13-seeds.md`: define #37 guarded synthetic identity/client demo seeds.
- `docs/planning/m2/issues/14-acceptance.md`: define #38 multi-tenant/client, delivery and browser acceptance exit.
