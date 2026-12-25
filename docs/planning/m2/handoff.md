# M2 handoff — identity and client access

Updated 2026-12-25. The specification remains authoritative. This handoff summarizes the implemented baseline and next work; use the [M2 plan](implementation-plan.md) for dependencies and issue scope, not its historical “unstarted” status text.

## Completed baseline

GitHub status checked earlier on 2026-12-25 showed #28–#32 and #16 closed. Local history includes the #32 and #16 merges into dev. A refresh during this documentation update failed because GitHub was unreachable; project-card and latest CI status were not rechecked. Validation records below preserve implementation-time evidence and may still describe pre-merge gates.

| Issue | Implemented behavior | Evidence |
|---|---|---|
| #28 | Registration sessions, login/logout, current identity/workspaces, hashed/rotated sessions, expiry and account checks, Origin/CSRF protection. | [Session validation](validation-issue-28.md) |
| #29 | Client-aware membership schema, CLIENT role and same-organization role/client constraints. | [Schema validation](validation-issue-29.md) |
| #30 | Sanitized, append-only security audit persistence atomic with critical mutations. | [Audit validation](validation-issue-30.md) |
| #31 | Per-request workspace authorization, owner settings/member listing, staff/client revocation, archived-client denial and owner protection. | [Authorization validation](validation-issue-31.md) |
| #32 | Authorized client CRUD/search/pagination, contacts, archive/reactivation, client-scoped detail and transactional audit events. | [Client API validation](validation-issue-32.md) |
| #16 | Native local SMTP sink, encrypted tenant/account job lanes, transactional enqueue, leased worker, retries/recovery/expiry and safe shutdown. | [Email validation](validation-issue-16.md) |

M1 setup, explicit migrations, shared Prisma/pg pool and guarded database/browser runners remain the foundation. The worker now processes supported delivery jobs; it is no longer idle. The existing Chromium registration/session regression does not establish full M2 acceptance.

## Next: #33 invitation lifecycle

Start [#33](https://github.com/ktul15/document-collection-saas/issues/33) from up-to-date dev; its dependencies #31, #32 and #16 are closed. Read the [invitation scope](issues/07-invitations.md), [API contracts](../../api.md), [email guide](../../development/email.md) and relevant modules before implementation.

- Owner invites STAFF; owner/staff invite CLIENT contacts. No public client signup, owner invitations or silent role/client reassignment.
- Add expiring, hashed, single-use invitation tokens with same-tenant role/client constraints. Existing users authenticate as the normalized invited email; new users set name/password.
- Creation/reissue must atomically persist invitation, audit and encrypted delivery job. Reissue revokes the previous pending invitation and uses a fresh token/logical event key.
- Acceptance separately creates/reactivates compatible membership, consumes the invitation, audits and establishes/rotates the session atomically. Set cookies after commit; acceptance does not enqueue creation mail.
- Integrate invitation source constraints and delivery eligibility with #16. Unsupported events currently fail closed. Reuse client archive policy and documented locking patterns.
- Verify expiry/reuse, mismatched email, disabled accounts, archived/foreign clients, conflicting membership, concurrent acceptance, accept/revoke races and transaction rollback. Capture real local SMTP delivery; never log token-bearing content.

## Remaining sequence

After #33: **#34 password reset**, then **#35 authentication/workspace UI**, **#36 client/contact UI**, **#39 owner team/settings UI**, **#40 owner audit API/UI**, **#37 synthetic seeds**, and **#38 M2 isolation/end-to-end exit**. Follow the plan's dependency graph; #34 can proceed independently of #33 once its own prerequisites are satisfied.

#34 must build the real reset lifecycle on the minimal PasswordResetToken anchor, register account delivery eligibility and enforce session invalidation. #16 alone supplies neither invitation nor reset endpoints. Owner-only organization audit access follows [ADR 0006](../../decisions/0006-organization-audit-access.md).

## Boundaries and validation

- Follow `AGENTS.md`: feature branches from updated dev, issue/project tracking, mandatory reviewer and user fix selection before staging/commit, actual PR CI inspection before merge, and completion evidence. Do not promote main or deploy as part of this handoff.
- Add reviewed migrations; never edit applied SQL/generated client. Development migration application is explicit: a merged migration or successful test replay does not establish local deployment status.
- Preserve marked test targets, restricted roles and exclusive runners. Read database/testing guides before operations. Use the linked validation records for exact prior results; no runtime tests were rerun for this documentation update.
- Email remains disabled by default. Configure local delivery through the email guide; no production SMTP guarantees are implied. Sending outside transactions permits a final eligibility race and duplicate mail after SMTP acceptance followed by a crash.
- Revisit per-process auth limits/proxy configuration before multi-instance hosting. Full M2 acceptance, production load, backups and compliance remain unverified.
- M3 introduces templates/requests; [M4 storage #17](https://github.com/ktul15/document-collection-saas/issues/17) gates private uploads/downloads and file isolation; M5 adds recurrence/reminders. Keep demo data synthetic.
