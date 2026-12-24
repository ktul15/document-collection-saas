# Document Collection SaaS — Product Requirements & Engineering Specification

**Audience:** Codex and developers implementing the application  
**Project type:** Production-oriented full-stack portfolio project  
**Target:** Usable MVP for small bookkeeping and accounting firms  
**Time budget:** Approximately 108 development hours over six weeks  
**Status:** Approved project selection; this document defines a proposed implementation baseline.

---

## 1. Instructions for Codex

Build a complete, original multi-tenant web application according to this specification. This is not a static dashboard, a UI-only prototype, or a tutorial CRUD project. All core workflows must use the real backend, persist data, enforce permissions on the server, handle failures and include appropriate tests.

If the repository already contains code, inspect its structure, dependencies, README and instructions before changing anything. Preserve useful existing work. If empty, initialize the project using the proposed stack.

Work incrementally by the milestones in Section 17. Before implementing a milestone, identify affected files, key decisions and tests. After each milestone, run relevant checks and report what is working, what is unimplemented, any trade-offs, and commands needed to reproduce the result. Maintain a concise implementation checklist in the repository. Do not invent test results or mark a feature done if it is mocked or incomplete.

Keep the implementation approachable for a developer with professional mobile development experience and practical Node.js/database knowledge. Explain PostgreSQL schema design, migrations and transaction choices where they affect implementation. Prefer straightforward, typed, testable code and a modular monolith. Explain decisions in the README or short architecture decision records (ADRs). Do not introduce unnecessary frameworks, microservices, event buses, or abstractions.

Do not request or embed actual production credentials, real financial statements, or sensitive client data. Seed fictional organizations and harmless synthetic sample documents. A publicly hosted demo must clearly prohibit uploading real sensitive records.

Where requirements allow discretion, prefer the simplest implementation satisfying the stated invariants. Document the choice. If a material requirement conflicts with another requirement, surface the conflict rather than silently removing functionality.

## 2. Product vision

Bookkeeping and accounting firms repeatedly collect documents such as bank statements, credit card statements, invoices, receipts, and payroll reports from business clients.

Today, a small firm may request these files through email, receive attachments across many conversations, manually update spreadsheets, and repeatedly remind clients about missing or incorrect documents.

Example: A firm with five employees and 50 clients requiring eight documents per client each month has approximately 400 document requirements to track every month.

The application should provide a central workspace for creating document requests, collecting files, reviewing submissions and tracking progress. Clients should have a simple, secure portal that tells them exactly what they need to submit. Staff should be able to see outstanding work without manually reconciling email threads.

The MVP is a document collection and review product, not accounting software, bookkeeping automation or a financial analysis tool.

## 3. Goals and success criteria

### Product goals

- Replace spreadsheet-based request tracking with a single authoritative view.
- Reduce repetitive work through reusable templates, automatically generated monthly requests, and reminders.
- Let clients securely submit documents and understand what is outstanding.
- Give staff a clear review queue and a reliable record of submitted, rejected and approved documents.
- Isolate each firm's records and files from every other firm's records and files.

### Engineering goals

- Demonstrate React and TypeScript frontend architecture, forms, reusable components, and server-state management.
- Demonstrate REST API design, business-domain modeling, PostgreSQL schema design, SQL queries, constraints, indexes and migrations, authentication, authorization and tenant isolation.
- Demonstrate reliable file storage, recurring work, idempotent operations, concurrency handling, automated testing and deployment.
- Produce an application that can be demonstrated end to end with synthetic data and whose architecture can be defended in an interview.

### MVP acceptance scenario

A firm owner creates an organization, invites a staff member and adds a client. A reusable monthly template creates a request for that client. The client signs in, sees the required documents, uploads files, and receives review feedback. A staff member approves correct submissions, rejects one incorrect submission, and the client uploads a replacement. The request completes when all required items are approved. The next month's request is generated only once despite repeated worker runs. The dashboard reflects accurate statuses, and an unrelated organization or client cannot access the request or its files.

## 4. Users, tenants and authorization

A **tenant** is one bookkeeping firm, represented by an organization. Each organization's business records are private to that organization. A user account represents one person and may belong to more than one organization.

### Roles

| Capability | Organization owner | Staff | Client |
|---|---|---|---|
| Manage organization settings | Yes | No | No |
| Invite/remove staff | Yes | No | No |
| Create/manage client records and invite client contacts | Yes | Yes | No |
| Create/manage request templates | Yes | Yes | No |
| Create/cancel requests and configure recurring rules | Yes | Yes | No |
| View organization-wide requests and dashboard | Yes | Yes | No |
| Review/approve/reject submitted documents | Yes | Yes | No |
| View own client requests | As staff | As staff | Own client only |
| Upload/replace requested documents | No (MVP) | No (MVP) | Own client only |
| Download files | Within organization | Within organization | Own client only |
| View organization audit history | Yes | No | No |

Organization-wide audit history is owner-only; staff see relevant request-level activity. This resolves the earlier role-table discrepancy in favor of FR-12 (approved during M2 planning; ADR 0006).

For MVP, all staff can see all clients within their own organization. Per-client staff assignment and custom granular permissions are out of scope. Organization owners cannot remove the last owner. Ownership transfer is optional; if omitted, there is exactly one owner created at registration.

A client record is a business receiving requests, not necessarily a user account. One or more client contacts may be invited to the same client record. A client contact can be scoped to multiple organizations via distinct memberships; each client membership refers to exactly one client record in that organization. For simplicity restrict a user to a single active membership per organization in MVP.

Authorization must be derived from authenticated identity, active organization membership and resource ownership, not from a role, client ID, or organization ID supplied by the browser. Every tenant-scoped query includes the validated organization identifier; client queries additionally include the associated client identifier. Hidden UI buttons are not authorization.

## 5. Product terminology and domain rules

- **Client:** a firm's customer business.
- **Request template:** reusable list of named document requirements (e.g. monthly financial documents).
- **Request:** collection of document requirements for a particular client and period, with a due date.
- **Request item:** one required document category within a request.
- **Submission:** one version of a file uploaded for a request item.
- **Recurring rule:** creates future requests for one client from a reusable template.
- **Notification:** invitation, new request, reminder, or rejection email.
- **Audit event:** immutable record of an important application action.

Example template: Monthly Bookkeeping — Bank Statement, Credit Card Statement, Sales Invoices, Expense Receipts.

An actual request is independent of its source template. It contains a snapshot of the template's requirements at creation. Editing a template changes future requests, never the requirements of already-created requests.

An item is considered satisfied only after a staff member approves its current submission. Uploading a file is not equivalent to approval. A request completes only when all of its items are satisfied.

## 6. Functional requirements

### FR-01 — Authentication and account onboarding

- Owner registration: name, email, password and organization name. Create user, organization, and owner membership atomically; prevent partial registration state.
- Login/logout; persistent authenticated sessions; current-user endpoint returns accessible workspaces and roles.
- Use secure password hashing (Argon2id or bcrypt with an appropriate cost); never store plaintext passwords.
- Invite staff or client contacts by email. Use a random single-use, expiring invitation token; store a hash rather than the raw bearer token. Existing users must authenticate with the invited email; new users may set their password through the invitation flow.
- Invitation acceptance checks expiration, matching email, organization and target client, and atomically creates membership/consumes invitation. Revocation invalidates unused tokens.
- Allow owner to revoke staff access and authorized staff to revoke client contact access. Enforce membership revocation on subsequent API calls, including file downloads.
- Include password-reset flow using expiring single-use tokens if email delivery is configured. In local/demo mode, use a controlled mail sink; avoid printing tokens in application logs.
- Do not offer public self-registration as a client. Clients join by invitation only.

### FR-02 — Workspace management

- Create workspace during owner onboarding.
- Workspace settings: name, business timezone (IANA timezone), default reminder preferences.
- Workspace switcher for users with multiple permitted workspaces.
- Owner sees team membership list, invitations and role labels.
- Organization-level settings are editable only by owners.

### FR-03 — Client management

- Create client with business name, optional reference code, contact details and optional internal notes.
- List clients with search, active/archived filters and pagination.
- Edit client details, invite contacts and view client overview: open requests, outstanding items, due dates, completed requests and associated recurring rules.
- Archive rather than hard-delete client records. Archived clients and their data remain viewable by staff; no new requests/reminders or recurring occurrences are generated while archived. Client access to their archived account is disabled. Existing open requests remain preserved for staff to cancel or resume after reactivation.
- Active client is required for new requests and client uploads.

### FR-04 — Request templates

- Create and edit template: name, optional description, ordered list of one or more unique nonempty document labels, and optional instructions per item.
- Examples: bank statements, receipts, invoices, credit card statements.
- Reorder, add and remove requirements when editing a template.
- Archive templates; historical requests retain their snapshot. Archived templates cannot be selected for new requests; pause dependent recurring rules and show a clear warning before archival.
- MVP does not include conditional requirements or optional items.

### FR-05 — Manual document requests

- Staff select a client and active template, supply a human-readable title, period label (e.g. November 2026), due date and optional client-facing instructions.
- Preview the requested items before creation; snapshot template items during creation.
- Request detail shows client, period, due date, progress, required items, submissions, feedback and activity.
- Create request in a database transaction or equivalent all-or-nothing operation. Avoid duplicate creation when a client retries the same API request: accept an idempotency key scoped to tenant and operation; reject reuse with different content.
- Staff can update due date and instructions while request is open, without mutating original item definitions.
- Staff can cancel an open request, with confirmation and a recorded reason. Cancelled requests become read-only for clients and cease reminders. Cancellation is terminal in MVP; create a new request if necessary.
- Completed requests remain read-only. Reopening is excluded from MVP.

### FR-06 — Client portal

- Responsive, simplified experience designed for nontechnical clients.
- Show only requests belonging to the authenticated contact's client record in the current organization.
- Show outstanding requirements, progress, due dates, review outcomes, instructions and past requests.
- Let clients upload one file per required item per attempt, view/download their authorized submissions, and replace rejected submissions.
- Show upload progress, limits, success/failure, and reviewer feedback.
- Client cannot change approval decisions, modify requests, browse other clients, view internal staff notes or access organization settings.
- When multiple contacts use the same portal, reflect the latest saved state and gracefully handle simultaneous actions.

### FR-07 — Document upload and storage

- Accept PDF, JPEG and PNG in MVP. Limit upload to 20 MiB per file (configurable). A submission represents one file; require a new item in the template for each separate document expected. Multi-file bundles and ZIP files are deferred.
- Implement upload through an authenticated API using bounded streaming/multipart parsing into private S3-compatible object storage. Set up MinIO or an equivalent private development adapter with the M4 upload feature; Docker is not a prerequisite. M1 does not provision object storage. Never store document binaries in PostgreSQL; persist only file metadata and private storage references.
- Check active organization, client ownership, request state, item state and size/type restrictions before accepting a submission; validate actual file signatures in addition to filename and declared MIME type. Do not execute or render uploaded content as HTML.
- Generate random, unique storage keys; store original filename only as metadata and sanitize it for downloads. Do not use original user filenames as object keys.
- Store size, media type, storage key, timestamps, uploader and submission version.
- Use private storage only. Download through an authorization-checked API that streams the file as an attachment; never expose bucket credentials or permanent public URLs. Use appropriate content headers and avoid caching sensitive responses.
- Save new submissions as immutable versions. Retain rejected versions and feedback for review history; only one current submission per item. Do not allow a client to overwrite an approved or currently pending review item.
- If storage upload succeeds but database commit fails, delete the newly uploaded object if safe; otherwise record an orphan-cleanup task and reconcile it with a bounded maintenance process. If storage fails, do not create a successful submission. Handle concurrent upload attempts with conditional writes and return a clear conflict response.
- Implement configurable per-user/tenant upload limits and rate limits. For the public portfolio demo, use synthetic data, constrained upload functionality or an isolated resettable environment. Malware scanning/quarantine is a required follow-up before accepting genuine sensitive production files; the MVP must not claim that type validation is malware detection.

### FR-08 — Review workflow

- Staff review queue includes all items pending review for their organization; filter by client, request, date and status.
- Staff open/download the current submission and view relevant metadata.
- Approve current pending submission, or reject it with a required client-visible reason.
- Rejection returns item to a state where a replacement may be submitted. Older versions remain viewable.
- Use atomic conditional writes/transactions to ensure conflicting simultaneous approvals/rejections cannot both succeed; verify the expected current submission and state. Losing requests receive HTTP 409 and frontend refreshes.
- Update request progress and derived completion consistently. A completed request must never have unapproved items.
- Record actions and relevant audit events. Notify client about rejection through the notification worker, avoiding duplicate jobs for the same event.

### FR-09 — Recurring requests

- Staff can configure a monthly rule for an active client and active template.
- Rule includes label, selected timezone (default organization timezone), first eligible month, generation day (1–28), due date offset in calendar days (0–60), and enabled state.
- Define period as the generation month's YYYY-MM. Use rule timezone for generation day and due dates; store actual due time as the end of the local due day converted to UTC.
- A worker periodically checks due active rules and generates one request per eligible occurrence.
- Use a PostgreSQL unique partial index on (organizationId, recurringRuleId, occurrencePeriod) WHERE recurringRuleId IS NOT NULL, with a check requiring occurrencePeriod when recurringRuleId is set. Repeated runs and concurrent workers cannot create duplicate occurrences.
- Missed occurrences during downtime: catch up eligible months in bounded batches; do not skip them silently. Do not backfill before first eligible month or for periods deliberately skipped while paused. Store a processing cursor or equivalent durable record; advance only when occurrence creation/skip is committed. Use transactions/conditional updates to avoid inconsistent progress.
- Enable/pause a rule; paused rules generate no new requests. When resumed, begin with the next eligible generation time; don't backfill paused occurrences. Edits affect future occurrences, not historical requests or existing occurrence period keys. Use explicit start/resume semantics and tests.
- Snapshot current template content for each generated request. Prevent rule generation if its client/template has been archived.

### FR-10 — Notifications and reminders

- Send invitation, new-request, rejection and reminder emails using a provider abstraction (SMTP is sufficient). Set up a native Mailpit installation or equivalent test email sink with M2 invitations and configured password resets; Docker is not a prerequisite. Introduce the minimal durable asynchronous delivery foundation in M2, extend it for M3/M4 events, and add recurring/reminder scheduling in M5. Do not include financial document contents or attachments in emails.
- Initial reminder policy: one email on the due day and one three calendar days after it, provided a request is open and contains items awaiting submission or replacement. Pending review alone does not warrant a client reminder. Staff can disable reminders in organization settings or manually resend a reminder with a clearly distinct action and rate limit.
- Background processing creates durable notification tasks with unique logical event keys so recurring scans cannot enqueue the same reminder multiple times.
- Worker claims pending jobs atomically, records attempts, retries transient failures with bounded backoff, and records terminal failure. Expired claims recover after a bounded lease; protect completion updates with claim tokens.
- Recheck that reminder is still relevant shortly before sending; skip canceled/completed requests, archived clients and revoked recipients.
- Deliver messages asynchronously so API requests do not wait on mail providers. Record provider failures and expose an operational log/status, without exposing secrets or token-bearing email content.
- Delivery guarantee is best-effort at-least-once with deduplication of logical notification tasks. A crash after an external email provider accepts delivery but before database acknowledgment can still cause a duplicate; document this limitation and use provider idempotency if supported. Do not claim exactly-once delivery.

### FR-11 — Dashboards and search

Staff dashboard:

- Open requests, overdue open requests, completed requests and items awaiting review.
- Upcoming due dates and actionable recent activity.
- Client list showing approved/total item progress and overdue status.
- Organization-scoped request list with search, pagination, filters (status, client, due date) and a deterministic sort.
- Status/metrics computed from authoritative persisted state; avoid counting canceled requests as overdue or completed.
- Dashboard filters should update URL/search parameters where useful.

Client dashboard:

- Active requests and number of outstanding items.
- Requests needing correction or upload, next due dates, and completed history.

### FR-12 — Audit and activity history

- Record significant actions: organization membership changes, invitations, client archive/reactivation, template and rule changes, request creation/cancellation/completion, submission upload, approval/rejection and reminder scheduling.
- Audit entry includes organization, timestamp, actor (user or system), action, entity type and ID, sanitized minimal metadata.
- Store audit events in the same database transaction as critical business state changes where feasible; never log document contents, credentials, tokens or sensitive file URLs.
- Events are append-only through application APIs. Owner can inspect organization audit history with pagination, filters and timestamps. Staff see relevant request-level activity; clients see only client-visible statuses and review feedback.

## 7. State machines and business invariants

### Request item states

| State | Meaning | Allowed next state |
|---|---|---|
| MISSING | No file submitted | PENDING_REVIEW |
| PENDING_REVIEW | Current submission awaiting decision | APPROVED or REJECTED |
| REJECTED | Correction required | PENDING_REVIEW (new immutable version) |
| APPROVED | Current submission accepted | None in MVP |

Every transition requires an open request. Submission versions retain their own historical status. The latest submission is authoritative for review, guarded by an item revision or equivalent compare-and-set check.

### Request states

- OPEN: initially created; contains at least one item not approved.
- COMPLETED: all items approved, completion timestamp recorded. Terminal.
- CANCELLED: explicitly canceled by staff. Terminal.

Overdue is a derived condition, not an independent persisted lifecycle state: request is OPEN and current time is past dueAt. Progress = approved item count / total item count. Persist counters only if maintained transactionally with source items; otherwise compute them.

### Must-always-hold invariants

1. Every tenant-scoped record belongs to exactly one organization; references must belong to the same organization.
2. A client may access only its client record and related requests/items/submissions, including when guessing raw IDs.
3. A request has at least one immutable item definition. Template modifications never alter historical items.
4. An item has at most one current submission; all submitted file versions are immutable.
5. Only authenticated permitted staff can approve/reject the current pending submission.
6. Terminal requests cannot receive uploads or reviews; completed requests have all items approved.
7. Exactly one request exists for a logical recurring occurrence, including during concurrent worker execution.
8. Duplicate logical reminder tasks are prevented; email transport itself may deliver duplicates after failures.
9. Archived/revoked entities cannot initiate new activity contrary to their state.
10. Files are never accessible through public bucket URLs or a lookup that omits authorization.

## 8. Screens and UX requirements

Use an original, clean professional SaaS visual language: neutral light surfaces, restrained accent color, clear typography, compact accessible tables, legible status labels, consistent spacing. No decorative filler metrics, fake cards or copied proprietary product interfaces. Mobile-first usability is especially important for file uploads in the client portal.

### Public and authentication routes

- Landing/sign-in entry (minimal product description)
- Register organization
- Login
- Invitation acceptance
- Password reset request/reset
- Unauthorized/not-found screens

### Staff workspace routes

- Overview dashboard
- Clients list
- Client detail, create/edit, invite contacts
- Templates list and template editor
- Requests list
- Request create form
- Request details with item status, current submission, history and review actions
- Review queue
- Recurring rules list and editor
- Team and workspace settings (owner only)
- Audit history (owner only)

### Client portal routes

- Client home / request list
- Request detail with individual upload/review cards
- Submission history and authorized download

All lists must provide loading/error/empty states, filter reset, and usable pagination. Forms must use field-level validation and display server errors; disable double submit while pending. For destructive actions use confirmation. Show informative status and success/failure feedback. Provide keyboard navigation, visible focus, labeled inputs, reasonable color contrast, responsive sidebar/mobile navigation and text alongside status colors. Avoid optimistic updates when server review conflicts or correctness make them misleading; refresh relevant query cache after mutation.

## 9. Architecture and technology

Use a modular monolith with two runtime processes: API and background worker. Share domain types and validation schemas where genuinely useful. Avoid building a separate scheduler product into this project; a narrow durable worker with periodic scans is enough.

| Layer | Proposed technology |
|---|---|
| Language | TypeScript (strict mode) |
| Web | React + Vite |
| Routing | React Router |
| Server state | TanStack Query |
| Forms / validation | React Hook Form + Zod |
| UI | Tailwind CSS; small reusable accessible component library |
| API | Node.js + Express |
| Database | PostgreSQL + Prisma ORM; versioned SQL migrations for constraints/indexes requiring custom SQL |
| Sessions | Opaque server-side sessions backed by PostgreSQL; secure cookie |
| Files | Private S3-compatible storage; native MinIO or equivalent development adapter introduced in M4 |
| Background processing | Node worker + persistent PostgreSQL jobs, periodic scans, row locks and leases |
| Email | SMTP transport abstraction; native Mailpit or equivalent local test sink introduced in M2 |
| Tests | Vitest, Supertest, Playwright |
| Infrastructure | Native local PostgreSQL setup, GitHub Actions, documented deployment; Docker/Compose deferred |

Pin mutually compatible stable dependency versions and commit a lockfile; do not hardcode assumptions about the latest package release. Use existing compatible libraries if repository already has equivalents. Document substitutions.

Proposed repository layout:

```text
apps/
  web/                  React frontend
    src/
      app/
      features/         domain-oriented pages, forms, queries
      components/
      api/
  api/                  Express API and worker entry point
    src/
      modules/          auth, orgs, clients, templates, requests,
                        submissions, recurrence, notifications, audit
      middleware/
      infrastructure/
      worker/
      config/
packages/
  shared/               shared DTOs and validation (if useful)
docs/
  architecture.md
  data-model.md
  api.md
  decisions/
infra/                  optional setup support; no Compose file required
.env.example
README.md
```

Use a workspace monorepo if initializing from scratch. Prefer feature-based modules, a thin routing layer, domain/service functions and explicit data access boundaries where meaningful. Avoid generic repositories or service classes that add no value.

## 10. Logical data model and database constraints

Use UUID primary keys. All tenant-scoped tables include a non-null organizationId. Store instants as PostgreSQL timestamptz and use explicit IANA timezones for calendar calculations. Apply validation in both API and persistence layers. Include createdAt/updatedAt where appropriate. Field names below are logical TypeScript names; map to consistent snake_case SQL table and column names.

| Table (logical name) | Important fields |
|---|---|
| users | normalized email, displayName, passwordHash, account status |
| organizations | name, timezone, reminder settings |
| memberships | organizationId, userId, role, optional clientId, status |
| sessions | token hash/identifier, userId, expiresAt |
| invitations | organizationId, email, role, optional clientId, tokenHash, expiry, consumedAt/revokedAt |
| clients | organizationId, business name, reference, contact metadata, internal notes, archivedAt |
| templates | organizationId, name, instructions, archivedAt |
| templateItems | organizationId, templateId, label, instructions, order |
| requests | organizationId, clientId, optional templateId, title, period label, dueAt, instructions, state, revision, completedAt, cancellation metadata, optional recurringRuleId and occurrencePeriod |
| requestItems | organizationId, requestId, label, instructions, order, status, currentSubmissionId, revision |
| submissions | organizationId, clientId, requestId, itemId, version, private storage key, original filename, type, size, uploader, current/historical review outcome, reviewer, review time/reason |
| recurringRules | organizationId, clientId, templateId, timezone, day, due offset, start month, enabled, next occurrence/cursor |
| notificationJobs | organizationId, logical event key, recipient reference, event type, delivery state, schedule, attempts, lease/token, lastError |
| accountNotificationJobs | userId, reset-token reference, unique logical event key per reset issuance, delivery state, schedule, attempts, lease/token, lastError; global account recovery with no organization dependency |
| auditEvents | organizationId, actorType/actorId, action, entityType/entityId, sanitized metadata, timestamp |
| idempotencyRecords | organizationId, operation, key, request fingerprint, result reference, expiry |

Relational integrity and migrations:

- Use foreign keys for users, organizations, memberships, clients, templates, requests, items and submissions. Add unique (organizationId, id) keys where needed so composite foreign keys such as (organizationId, clientId) prevent cross-tenant references. A submission must reference its actual request/item/client chain; currentSubmissionId must reference a submission belonging to that same item. Database constraints supplement server-side authorization.
- Enforce non-null required fields, valid role/state values, positive submission versions/sizes, and paired recurringRuleId/occurrencePeriod values with SQL constraints. Define deletion behavior explicitly; restrict deletion of business history and use archival states.
- Normalize template items and request items into separate rows; copy template item content into request items at creation. Use JSONB for bounded audit metadata or settings where useful, not as a substitute for core relationships.
- Commit Prisma schema and reviewed SQL migrations. Use custom migration SQL for partial indexes or constraints not expressible in the ORM schema. Apply migrations explicitly during setup/deployment; do not use schema push as the production migration strategy.

Recommended indexes (adjust after real query design):

- Unique normalized user email.
- Unique organizationId + userId on memberships; index userId + status for workspace lookup.
- Unique invitation tokenHash; indexes on session and token expiry for bounded worker cleanup; always validate expiry during authentication/acceptance.
- Clients: organizationId + archivedAt + businessName.
- Requests: organizationId + state + dueAt; organizationId + clientId + createdAt; unique partial index for (organizationId, recurringRuleId, occurrencePeriod) WHERE recurringRuleId IS NOT NULL.
- Template items: unique organizationId + templateId + order. Request items: unique organizationId + requestId + order; organizationId + status + requestId for review queue.
- Submissions: unique organizationId + itemId + version; unique storageKey.
- Recurring rules: enabled + next processing time.
- Notification jobs: unique organizationId + logical event key; state + scheduledAt; state + lease expiry.
- Audit events: organizationId + timestamp (descending), optionally organizationId + entityId + timestamp.
- Idempotency records: unique organizationId + operation + key; index expiry for bounded cleanup. Define the key reuse window explicitly and check expiry transactionally.

Use transactions for request creation, submit/review/cancel transitions, membership activation, durable recurrence advancement and notification/audit enqueue where tied to critical state. Make transaction callbacks safe to retry; never perform non-idempotent external I/O inside retriable DB transactions. For concurrent state changes, lock the shared request row with SELECT ... FOR UPDATE before validating/mutating dependent items and submissions; use a consistent lock order across upload/review/cancel paths. Conditional revision/state updates may supplement locking. Retry deadlocks or serialization failures with bounded retries; return HTTP 409 for stale business state. Confirm completion in the same transaction as approval.

Account recovery is global to a user: enqueue one reset delivery job per token issuance in accountNotificationJobs, including users with zero or multiple active memberships. Never invent a tenant, fan out mail per membership, or cancel account recovery solely because a membership is revoked. Tenant-owned records retain non-null organizationId; account jobs are account-scoped, use required user/token references and are never exposed through organization APIs. Both job lanes use the same bounded claim/acknowledgment rules.

Claim due notification jobs in a short transaction using SELECT ... FOR UPDATE SKIP LOCKED and persist the lease/token before committing. Send email outside the transaction, then conditionally acknowledge using that token. Use the same bounded claim pattern where appropriate for recurrence scans; unique occurrence constraints remain the final duplicate safeguard. PostgreSQL has no automatic TTL cleanup: implement indexed, bounded expiry cleanup in the worker, while enforcing expiration on every relevant request.

## 11. API contract

Prefix API with /api/v1. Workspace-scoped routes use /organizations/:orgId; in the table below, **O** refers to that prefix. The server validates membership and resource ownership for every request under O. Client-facing routes can reuse resource access logic but must return only client-safe response DTOs.

Representative REST endpoints:

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /auth/register, /auth/login, /auth/logout | Auth lifecycle |
| GET | /auth/me | Session and accessible workspaces |
| POST | /auth/password-reset/request, /auth/password-reset/confirm | Reset password |
| POST | /invitations/accept | Accept single-use invitation |
| GET/PATCH | O | Workspace details/settings |
| GET | O/members | Team |
| POST | O/invitations | Invite authorized staff/client |
| DELETE | O/invitations/:id, O/members/:id | Revoke |
| GET/POST | O/clients | Client list/create |
| GET/PATCH | O/clients/:id | Client detail/edit |
| POST | O/clients/:id/archive, O/clients/:id/reactivate | State changes |
| GET/POST | O/templates | Templates |
| GET/PATCH | O/templates/:id | Template detail/edit |
| POST | O/templates/:id/archive | Archive template |
| GET/POST | O/requests | Request list/create |
| GET/PATCH | O/requests/:id | Request detail/update |
| POST | O/requests/:id/cancel | Cancel request |
| GET | O/requests/:id/items/:itemId/submissions | Authorized history |
| POST | O/requests/:id/items/:itemId/submissions | Multipart upload |
| GET | O/submissions/:id/download | Authorized streaming download |
| POST | O/submissions/:id/approve | Approve current version |
| POST | O/submissions/:id/reject | Reject with reason |
| GET | O/review-queue | Pending reviews |
| GET/POST | O/recurring-rules | Rule list/create |
| PATCH | O/recurring-rules/:id | Edit/pause/resume rule |
| POST | O/requests/:id/remind | Manual reminder |
| GET | O/dashboard | Scoped dashboard statistics |
| GET | O/audit-events | Owner audit trail |
| GET | /health/live, /health/ready | Liveness/readiness |

Return meaningful HTTP codes: 201 for creation, 200 for successful response, 204 where appropriate, 400/422 validation, 401 unauthenticated, 403 role denial, 404 missing or inaccessible cross-scope resources, 409 stale/invalid state transition or idempotency conflict, 413 oversized upload, 415 unsupported file type, 429 rate limit. Do not return raw DB errors or sensitive stack traces. Use a consistent machine-readable error response with code, safe message, optional field errors and correlation ID.

Use bounded pagination (e.g. default 20, max 100) and deterministic ordering. Whitelist supported sort/filter fields, validate identifiers and payloads, and reject unexpected privileged fields. Write API docs with request/response examples and authorization expectations for key routes.

## 12. Security and privacy requirements

Financial documents are sensitive. Treat security as a core engineering concern, not future polish.

- Authentication: strong password hashing; opaque unpredictable session token; rotate session on login, revoke on logout/reset; expiry; production cookies HttpOnly, Secure, appropriate SameSite and scoped path/domain.
- CSRF: protect state-changing cookie-authenticated requests with verified Origin plus a suitable CSRF token mechanism. Restrict CORS to configured client origins with credentials only where necessary. Prefer serving frontend and API under one origin.
- Enforce authorization server-side on all endpoints, including list/search, nested resources, file downloads, worker actions, and dashboard aggregates.
- Validate all user input; use parameterized SQL or typed ORM queries; whitelist writable fields and dynamic sort/filter identifiers. Never interpolate untrusted input into raw SQL. No untrusted HTML rendering.
- Rate-limit authentication, invitations, reminders, uploads and sensitive endpoints; configure trusted proxy deliberately. Apply secure response headers and HTTPS in deployed environments.
- Minimize sensitive returned fields. Never log passwords, session identifiers, invitation/reset tokens, private file contents or sensitive metadata.
- Keep secrets in environment variables or deployment secret management; commit only a safe .env.example. Use private object storage permissions and least-privilege credentials.
- Set file size limits at API and proxy boundaries. Downloads require fresh authorization; sanitized filenames and attachment content disposition.
- Avoid hard deleting business history during normal operation. Document retention/deletion limitations, backup/restore procedures, and how a real production rollout would implement organization-level erasure and file cleanup.
- Test authorization as an attacker would: change orgId/clientId/requestId/itemId/submissionId and check that responses do not reveal unrelated records.
- MVP is portfolio-grade, not certified production-ready for sensitive financial information. Before use with real clients, require security review, malware scanning/quarantine, retention/deletion policies and reliable backups. No compliance claims (SOC 2, GDPR, etc.) without actual evidence.

## 13. Reliability, performance and observability

- Persist business state across restarts. No essential recurring work may exist only in setTimeout/setInterval memory.
- Configure worker poll interval (e.g. 30–60 seconds), batch limits, lease duration, max attempts and retry backoff. Use a periodic reconciliation pass for missed work.
- Make retries explicit and safe. Use durable logical identifiers, unique indexes, atomic claims and conditional completion updates.
- Use structured logs with correlation IDs, timestamps, severity, component and safe error codes. Worker logs should record job/event IDs, attempts and outcomes without sensitive content.
- Liveness checks process health; readiness validates required dependencies, without leaking configuration. Handle graceful shutdown and stop claiming work when shutting down.
- Avoid unbounded queries and file buffering. Use projections and indexes appropriate for scoped queries. Avoid N+1 requests when listing request progress.
- Initial synthetic load target: one firm with 100 clients, 12 months of requests and 8 items per request, plus multiple tenants. Measure API latency with realistic seeded data, document environment and measured results. Aim for typical indexed list GET responses under 500 ms at 10 concurrent simulated users locally (excluding file transfer and cold starts); report actual results rather than asserting a guaranteed production SLA.
- Provide basic operational visibility: failed notification jobs, queue backlog, worker logs. Full observability platform is out of scope.

## 14. Testing and acceptance criteria

Do not rely solely on UI clicks. Cover domain invariants with automated tests against a dedicated real PostgreSQL test database with committed migrations applied and private storage/test adapters where appropriate.

| Level | Required coverage |
|---|---|
| Unit | Date/timezone recurrence decisions, reminder eligibility, state transition validation, permission helpers, input validation |
| API integration | Auth/session lifecycle, invitations, tenant isolation, client scoping, template snapshots, request creation, review, file checks, idempotency, cancellation |
| Concurrency | Two review actions race; upload vs cancel; two workers generate same occurrence; duplicate reminder scans; worker lease recovery |
| End-to-end | Owner onboarding, client invite, create request, client upload, rejection/replacement, approval/completion, access denial |
| Regression | Archived clients/templates, revoked memberships, completed/canceled requests, stale review/submission state, invalid/oversized files |

### Mandatory acceptance checks

- [ ] Owner registration creates all required records; session establishes and logout invalidates access.
- [ ] Staff and client contact invitations are single-use and expire; incorrect/revoked membership cannot gain access.
- [ ] Two tenants exist with similar client names; neither can read/write the other's resources or download files by ID.
- [ ] Two clients within one firm cannot access each other's requests or files.
- [ ] Editing a template does not alter a previously created request.
- [ ] Retrying the same manual request with same idempotency key creates only one request; conflicting payload is rejected.
- [ ] Unauthorized, oversized and mismatched-signature files are rejected; valid upload is stored privately and database metadata is persisted.
- [ ] Simulated file upload/DB failure does not cause a successful-looking submission or unreconciled object silently.
- [ ] Client uploads a valid file, staff rejects with feedback, client uploads replacement, and both immutable versions remain in history.
- [ ] Two concurrent conflicting reviews cannot both succeed; approval and completion remain consistent.
- [ ] Request completes only after every required item is approved; canceled/completed requests reject further mutation and reminders.
- [ ] Repeated or concurrent recurring scans produce one request per rule and occurrence; missed periods and pause/resume semantics are tested.
- [ ] Repeated scans do not duplicate reminder jobs; completed or canceled requests skip unsent reminders.
- [ ] Worker retries failures, can recover expired claims, and stale claim holder cannot update a reclaimed job.
- [ ] Audit records reflect important business events without leaking private data.
- [ ] Staff/client lists provide loading, empty, error and pagination states; portal works at mobile widths.
- [ ] Local environment starts reproducibly from documented commands, tests pass, and a synthetic demo can be reset/reseeded safely.

## 15. Configuration, deployment and sample data

Provide .env.example with safe placeholders for the database URL and application settings needed in M1. Add email settings with M2 delivery and object storage settings with M4 uploads; the full configuration eventually includes app origin, session settings, object storage endpoint/bucket/credentials, email transport, job poll interval, file size cap and environment. Validate settings for enabled features at startup; absent SMTP/storage configuration must not block M1 when those workflows are unimplemented/disabled. Never silently disable an enabled feature with invalid configuration. Never commit .env secrets.

Docker and Compose are deferred by user decision and are not prerequisites for current milestones. M1 issue #3 documents and verifies a native/local PostgreSQL instance, project-specific development credentials/database, local connectivity, restart persistence, and safe shutdown versus an explicit guarded reset. Do not change unrelated existing databases or install services as part of a planning-only change. Introduce the local SMTP sink and durable invitation/reset delivery in M2; introduce private development object storage and privacy/persistence checks in M4. Document initialization, Prisma client generation, migration application, seeding, dev commands, test commands, and clean shutdown as each feature is implemented. Ensure test/seed/reset commands cannot accidentally target production data; add synthetic demo reset instructions with the relevant workflows. Reconsider optional Docker orchestration only in a later explicitly approved change.

CI checks: install from lockfile, generate Prisma client, apply committed migrations to a clean PostgreSQL test database, lint, type-check, unit/integration tests, frontend/backend production build. E2E may run in CI or as a documented separate command; report which tests actually ran.

Deploy frontend and API with HTTPS and configure private object storage, managed PostgreSQL with documented connection limits, pooling and backup/restore configuration, and a worker process that remains running. Do not choose a provider that sleeps indefinitely when there are no HTTP requests if it is responsible for monthly automation. Document provider-specific setup, costs/limitations and health checks. Do not deploy externally without necessary user credentials/permission.

Seed two completely fictional organizations with owners/staff, clients and contacts; multiple templates; active, overdue, completed and canceled requests; pending/rejected/approved submissions; recurring rules and audit history. Supply synthetic PDFs or images visibly marked "DEMO — NOT REAL FINANCIAL DATA." Demo accounts must be restricted to demo environments, and any public version must not expose administrative tooling or real credentials.

## 16. Explicit non-goals

Defer until after the MVP:

- Paid plans, subscription billing, payment processing.
- OCR, AI extraction, classification and automatic approval.
- Accounting system integrations, bank connections and financial calculations.
- Custom workflow builder, advanced role permissions, per-staff client assignments and enterprise SSO.
- WebSocket collaboration, native mobile apps and complex analytics.
- Multi-file submission, ZIP, in-app PDF editor or advanced file preview.
- Arbitrary schedule syntax, workflow orchestration, external developer SDK and webhooks.
- Exactly-once external email delivery and multi-region infrastructure.
- Real customer rollout, regulatory certification and handling actual confidential financial records.

If schedule pressure arises, prioritize the complete secure manual workflow first. Then complete recurring generation and reminders, followed by polish. Do not trade away tenant isolation, authorization, data integrity or critical tests to add cosmetic features.

## 17. Implementation milestones (108 hours)

The estimates are planning targets, not promises. Keep each milestone runnable and tested. Report unfinished requirements and obtain a scope decision before declaring an incomplete MVP finished.

| Week | Budget | Scope / exit condition |
|---|---:|---|
| 1 | 18 h | Review requirements; scaffolding, native/local PostgreSQL setup, schema/indexes, route structure, UI shell, auth foundation; document architecture. Build starts and tests run. |
| 2 | 18 h | Sessions, organization membership, role authorization, invitations, native SMTP test sink/minimal durable email delivery, and client management; tenant-isolation tests and seed data. |
| 3 | 18 h | Template editor, request creation/lists/details, item state machine, activity events, basic dashboard; snapshot and idempotency tests. |
| 4 | 18 h | Client portal, private development storage setup and verification, upload/versioning, review/rejection/replacement, cancellation and completion; negative authorization and concurrent transition tests. |
| 5 | 18 h | Recurring monthly rules, durable worker, reminder notifications, operational visibility, recurrence/retry tests. |
| 6 | 18 h | Complete missing essentials, accessibility/responsive review, security regression, end-to-end and synthetic load test, CI/deployment config, README and portfolio documentation. |

At the end of Week 4, demonstrate a complete manual request lifecycle. Do not move forward on a broken foundation.

## 18. Final deliverables

- Working React application, Node/Express API and persistent worker in the repository.
- PostgreSQL schema, versioned migrations, relational constraints, indexes and reproducible test/demo data.
- Secure private file-storage integration and test email transport.
- Automated tests for critical functionality and concurrency; documented actual results.
- Reproducible native/local setup, staged example config, CI workflow and repeatable deployment instructions; Docker/Compose remains deferred.
- Professional README with product overview, screenshots, instructions, tested demo credentials (demo only), architecture diagram, important APIs, design trade-offs and known limitations.
- Data model diagram and short ADRs covering tenant isolation, authentication/session choice, upload consistency, request version snapshots, recurrence idempotency and worker reliability.
- API examples and a simple end-to-end demonstration script.
- A concise portfolio case study explaining actual problems solved, tested behavior, limitations and improvements; do not fabricate performance numbers or production usage.

## 19. Definition of done

A feature is done when its business workflow works with the real backend, server authorization is enforced, persistence and error handling are implemented, relevant tests pass, and the README/contract is current. The project is done only when the mandatory acceptance checks are addressed and the full synthetic MVP can be run and demonstrated.

If deployment, credentials, or real-provider tests are unavailable, report exactly what could not be validated; provide reproducible configuration rather than claiming live deployment.

**Start by inspecting the repository and proposing the first milestone implementation plan. Then implement in small, verifiable increments.**
