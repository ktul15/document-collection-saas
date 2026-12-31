# Guarded synthetic demo (M2/M3)

Issue #37 adds a **local-only**, disposable `document_collection_demo` database on the existing checkout-marked PostgreSQL 18 cluster (`127.0.0.1:55432`). Its separate `dcs_demo` owner has no superuser, CREATEDB, CREATEROLE, replication, bypass-RLS or inherited role privileges. Development, test and shadow databases are never seed/reset targets. Read [local PostgreSQL](local-postgresql.md) and [Prisma](prisma.md) first.

## Setup and seed

Use Node 24.21.0/npm 11.19.0 from the repository root, with dependencies/client generated and the marked cluster running:

```sh
npm run db:start
npm run demo:setup
npm run demo:seed
npm run demo:seed
```

`demo:setup` explicitly provisions only absent demo resources and applies committed migrations; it never drops data. It rejects existing foreign/unmarked resources rather than adopting them. Run infrastructure commands one at a time. Do not run schema setup/reset while the demo API/worker is running.

The helpers verify the checkout/server data directory, fixed host/port, database owner, role/database markers, role privileges and absence of inherited memberships. Seed/reset additionally check database identity over the actual application connection. Production mode in either the process or root `.env` is forbidden. Exported `DATABASE_URL`, `TEST_DATABASE_URL` and `SHADOW_DATABASE_URL` are rejected; unset them for management commands. The normal development `DATABASE_URL` in root `.env` is preserved and ignored for target selection. An optional `DEMO_DATABASE_URL` in the environment or root `.env` must exactly match the generated demo URL; foreign values and URL query/fragment overrides are refused. No caller-supplied URL/name selects a management target.

Private mode-600 `.local/postgres/demo.json` holds checkout metadata, a generated database password and a **demo-only** `loginPassword`. Inspect that field locally to sign in; do not paste it into tickets, logs or commits. All demo accounts share this random per-checkout password, hashed with the existing Argon2id profile. No fixed usable credential is committed or printed. `.local/postgres/demo.env` contains the private demo database connection for the API. Neither file changes root `.env`. Preserve the metadata: setup does not silently rotate existing credentials or repair ownership/privilege failures. Do not delete/edit markers to bypass a refusal.

To run the real API against this target in a separate shell (stop any API on port 3001 first):

```sh
set -a
. ./.local/postgres/demo.env
set +a
export EMAIL_ENABLED=false
npm run dev
```

The API still needs a valid `CSRF_SECRET` and the normal origin settings from [README](../../README.md). Exported configuration overrides the unchanged root `.env`. Close this shell after the demo so its `DATABASE_URL` does not affect later commands. Keep the worker stopped. Seeding never imports a mail producer or queues mail. Normal interactive invitation/reset actions are outside seeding; email is disabled in the example above. Never enable external SMTP for this demo or enter real client data.

## Dataset and accounts

All emails use reserved `example.test`; all business names and notes clearly identify synthetic data. There are 2 organizations, 10 users, 4 clients, 11 memberships, 4 templates, 6 current template items, 6 requests, 12 request-item snapshots and 25 sanitized audit events. Stable UUIDs and timestamps make fresh fixture data repeatable; password salts are deliberately random. Organizations have reminders disabled. Memberships have ACTIVE/REVOKED states; an ACTIVE contact linked to an archived client has no accessible workspace (there is no separate archived membership enum).

| Login email | Access |
| --- | --- |
| `owner.north@example.test` | Owner, DEMO — Northstar Books |
| `owner.south@example.test` | Owner, DEMO — Southstar Books |
| `staff.north@example.test` | Staff, Northstar |
| `staff.south@example.test` | Staff, Southstar |
| `contact.shared@example.test` | Client contact for Willow Bakery in **both** workspaces |
| `contact.second@example.test` | Second contact on Northstar's same Willow Bakery |
| `contact.other@example.test` | Contact on Northstar's separate Willow Studio |
| `staff.revoked@example.test` | Revoked Northstar staff; login works, no workspace |
| `contact.revoked@example.test` | Revoked Northstar contact; login works, no workspace |
| `contact.archived@example.test` | Active contact on archived Northstar client; login works, no workspace |

Both firms have identically named Willow Bakery businesses to demonstrate tenant isolation. Northstar also has Willow Studio and Archived Willow. Audit history contains owner registration, client creation/archive and membership revocation with validated minimal metadata. These are synthetic fixture events, not evidence of actual invitation delivery. No sessions, invitations, reset tokens or notification jobs are seeded. No live bearer material, financial records, files, submissions, approvals, completed requests or recurring rules are created. Upload/version history, review and approval-driven completion remain M4; recurrence/reminders remain M5. Terminal-state fixtures in other integration tests do not represent a delivered completion workflow.

## M3 walkthrough

Sign in as either owner or staff and open Templates, Requests and Overview at `/workspace`:

- Each tenant has an active **DEMO — Monthly bookkeeping** template at revision 2 with a revised sales-invoice requirement, and an archived **DEMO — Legacy bookkeeping** template.
- Each tenant has one future OPEN request (January 2099), one overdue OPEN request (January 2026) and one CANCELLED request with a synthetic reason. Northstar spans Willow Bakery and Willow Studio; Southstar uses its own Willow Bakery. Matching names do not share tenant records.
- Every request retains the original two ordered bank-statement/expense-receipt requirements and instructions, both MISSING, even though the active source template was edited and the legacy source archived. New requests from the active template preview its revised definition.
- Before interactive edits, each dashboard has 2 open, 1 overdue, 0 completed and 0 pending-review requests/items, with 0/4 approved item progress across non-canceled requests. Each request detail has 0/2 approved items. Canceled requests do not inflate dashboard progress or overdue work.

Dates are fixed for deterministic reset/reseed, using end-of-day in the workspace timezone. The example counts assume the clock is after February 1, 2026 and before January 31, 2099. Seed audit events describe synthetic creation, template edit/archive and cancellation; they do not claim actual API calls or email delivery. No idempotency receipts are seeded.

An existing M2 dataset is deliberately **not upgraded by reseeding**: seed remains a no-op that preserves edits. To get M3 examples, stop the demo API/worker, preserve any wanted demo work, then use the exact reset/reseed commands below.

## Repeat and destructive reset

On an empty schema, seeding creates the fixture in one transaction. A second run recognizes the stable users, organizations and registration events and performs no writes; it preserves interactive edits, added records and changed passwords. It does not repair missing client/membership rows. Unknown or partially initialized identity data is refused. Reset is the explicit way to restore the baseline:

```sh
# Deletes ALL demo application data, including interactive additions and sessions.
npm run demo:reset -- --confirm=document_collection_demo
npm run demo:seed
```

No reset occurs without the exact confirmation. Reset deletes application rows in FK order in one transaction, retaining schema/migration history and private credentials. Reseeding restores fixed IDs/times and the original generated demo password. Concurrent seed/reset transactions use the same advisory lock; a competing operation fails safely and can be retried after the first completes. Database errors roll the transaction back and CLI errors expose no SQL, connection strings, passwords or child output. A failure is reported with nonzero exit; consult command/confirmation, environment, local markers, private file permissions and migration prerequisites rather than bypassing guards.

These commands are local tooling, never HTTP endpoints or public demo administration. A deployed/public demo requires its own isolation and reset design. This feature adds no migration, dependency, SMTP or storage requirement.
