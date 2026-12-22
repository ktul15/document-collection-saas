## Goal

Set up a Docker-free local SMTP test sink and the minimal durable asynchronous delivery foundation needed for M2 invitations and configured password resets.

Moved from issue #3 by the Docker-deferral decision tracked in #15. This is future M2 work, not delivered by the M1 planning change.

## Prerequisites and sequencing

- Local PostgreSQL setup (#3) and reviewed persistence foundation (#5).
- Introduce notification job persistence with the M2 security workflows. Invitation/reset features cannot be declared complete before asynchronous delivery works.
- Later M3 new-request and M4 rejection notifications extend this foundation; M5 adds recurring scans and reminder eligibility/scheduling.

## Scope

- Choose and document a native Mailpit installation or equivalent safe local SMTP sink; Docker is not a prerequisite.
- Configure SMTP endpoint, synthetic recipients, startup/readiness, shutdown, and any retained local mail data; keep UI/SMTP listeners local.
- Enqueue jobs transactionally with relevant state changes using unique logical event keys.
- Add worker claims/leases, token-guarded acknowledgement, bounded retries/backoff, expired-claim recovery, and eligibility/expiry/revocation rechecks.
- Send outside database transactions. Never log tokens or token-bearing email bodies; preserve best-effort at-least-once delivery limitations.

## Acceptance criteria

- [ ] Local SMTP sink is reachable and captures a synthetic email without external delivery.
- [ ] Setup, configuration, startup, shutdown, and cleanup are reproducible without Docker.
- [ ] Invitation and configured password-reset APIs enqueue rather than sending inline.
- [ ] Delivery, duplicate-event prevention, transient failure/retry, lease recovery, stale completion, and invalid/revoked-recipient cases are tested.
- [ ] SMTP configuration is required when email workflows are enabled; unavailable delivery is reported honestly.

## Verification and completion evidence

Record exact native-service setup, synthetic send/capture results, PostgreSQL job/worker integration tests, relevant API tests, limitations, and the implementation PR. No credentials or real email recipients are required in repository files. Estimate during detailed M2 planning; this follow-up is outside the M1 18-hour task budget.
