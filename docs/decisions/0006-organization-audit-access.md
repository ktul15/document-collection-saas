# ADR 0006: Owner-only organization audit history

**Status:** Accepted by user on 2026-12-24 during planning issue #27; implementation remains M2 issue #40.

## Context

The specification section 4 role table permitted staff to view organization audit history, while FR-12, screen requirements and the API contract make it owner-only. Authorization needs one explicit rule before implementation.

## Decision

Organization-wide audit history is visible only to an active owner membership. Staff see relevant request-level activity introduced with M3/M4; clients see their own permitted statuses and feedback. Both API authorization and UI follow this distinction. The specification role table is corrected to agree with FR-12. Audit records remain append-only through application APIs and tenant-scoped regardless of viewer.

## Validation and consequences

Issue #40 implements owner-only GET /organizations/:orgId/audit-events and its read-only UI, with pagination/filter validation, sanitized metadata, owner success, staff/client denial and cross-tenant tests. #30 provides the earlier transactional audit writer. No runtime permission or endpoint is implemented by this decision.
