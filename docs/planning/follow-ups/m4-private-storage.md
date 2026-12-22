## Goal

Set up private S3-compatible development storage and verify it before declaring M4 uploads/downloads complete.

Moved from issue #3 by the Docker-deferral decision tracked in #15. This is future M4 work, not delivered by the M1 planning change.

## Prerequisites and sequencing

- Local PostgreSQL setup (#3), persistence foundation (#5), and the M2 authorization/M3 request foundations.
- Finish this setup before accepting the M4 manual upload/review lifecycle. Database binaries and public buckets are not acceptable substitutes.

## Scope

- Choose an available native MinIO installation or equivalent private S3-compatible development service/adapter; Docker is deferred, and selecting a paid/remote service requires separate authorization.
- Document endpoint, bucket, development-only credentials, startup/readiness, shutdown, persistence, and a separate guarded destructive reset procedure.
- Implement repeatable bucket initialization without losing existing objects; enforce private access and generated storage keys.
- Keep credentials server-side. Integrate with the M4 authenticated API streaming/validation and storage/DB failure compensation requirements; a storage adapter must not bypass permissions or pretend mocked uploads are persisted.

## Acceptance criteria

- [ ] Setup and initialization work without requiring Docker.
- [ ] Authenticated synthetic object upload/download succeeds; anonymous bucket listing and object retrieval fail.
- [ ] Initialization is idempotent and restart preserves synthetic objects.
- [ ] Destructive reset is explicit, local/development scoped, and separately documented.
- [ ] M4 tests cover unauthorized/cross-tenant downloads and upload/storage/DB failure handling with real private storage or the specification's supported test adapters.

## Verification and completion evidence

Record exact setup and privacy/persistence checks, real M4 integration results, limitations, and implementation PR. Never use real financial documents or commit service secrets. Estimate during detailed M4 planning; this follow-up is outside the M1 18-hour task budget.
