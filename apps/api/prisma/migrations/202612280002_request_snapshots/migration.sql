BEGIN;

CREATE TYPE "request_state" AS ENUM ('OPEN', 'COMPLETED', 'CANCELLED');
CREATE TYPE "request_item_status" AS ENUM ('MISSING', 'PENDING_REVIEW', 'APPROVED', 'REJECTED');

CREATE TABLE "requests" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "client_id" UUID NOT NULL,
  "template_id" UUID,
  "title" VARCHAR(160) NOT NULL,
  "period_label" VARCHAR(160) NOT NULL,
  "due_at" TIMESTAMPTZ(3) NOT NULL,
  "due_date_timezone" VARCHAR(64) NOT NULL,
  "instructions" VARCHAR(4000),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "state" request_state NOT NULL DEFAULT 'OPEN',
  "completed_at" TIMESTAMPTZ(3),
  "cancelled_at" TIMESTAMPTZ(3),
  "cancellation_reason" VARCHAR(4000),
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "requests_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "requests_title_check" CHECK (title <> '' AND title !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT "requests_period_label_check" CHECK (period_label <> '' AND period_label !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT "requests_due_date_timezone_check" CHECK (due_date_timezone <> '' AND due_date_timezone !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT "requests_instructions_check" CHECK (instructions IS NULL OR (instructions <> '' AND instructions !~ '^[[:space:]]|[[:space:]]$')),
  CONSTRAINT "requests_cancellation_reason_check" CHECK (cancellation_reason IS NULL OR (cancellation_reason <> '' AND cancellation_reason !~ '^[[:space:]]|[[:space:]]$')),
  CONSTRAINT "requests_revision_check" CHECK (revision >= 1),
  CONSTRAINT "requests_lifecycle_check" CHECK (
    (state = 'OPEN' AND completed_at IS NULL AND cancelled_at IS NULL AND cancellation_reason IS NULL) OR
    (state = 'COMPLETED' AND completed_at IS NOT NULL AND completed_at >= created_at AND cancelled_at IS NULL AND cancellation_reason IS NULL) OR
    (state = 'CANCELLED' AND cancelled_at IS NOT NULL AND cancelled_at >= created_at AND cancellation_reason IS NOT NULL AND completed_at IS NULL)
  ),
  CONSTRAINT "requests_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "requests_organization_client_fkey" FOREIGN KEY (organization_id, client_id) REFERENCES clients(organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "requests_organization_template_fkey" FOREIGN KEY (organization_id, template_id) REFERENCES templates(organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "requests_organization_id_key" ON requests(organization_id, id);
CREATE INDEX "requests_organization_state_due_id_idx" ON requests(organization_id, state, due_at, id);
CREATE INDEX "requests_organization_client_created_id_idx" ON requests(organization_id, client_id, created_at, id);
CREATE INDEX "requests_organization_template_idx" ON requests(organization_id, template_id);

CREATE TABLE "request_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "request_id" UUID NOT NULL,
  "label" VARCHAR(160) NOT NULL,
  "instructions" VARCHAR(4000),
  "order" INTEGER NOT NULL,
  "status" request_item_status NOT NULL DEFAULT 'MISSING',
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "request_items_pkey" PRIMARY KEY (id),
  CONSTRAINT "request_items_label_check" CHECK (label <> '' AND label !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT "request_items_instructions_check" CHECK (instructions IS NULL OR (instructions <> '' AND instructions !~ '^[[:space:]]|[[:space:]]$')),
  CONSTRAINT "request_items_order_check" CHECK ("order" BETWEEN 0 AND 99),
  CONSTRAINT "request_items_revision_check" CHECK (revision >= 1),
  CONSTRAINT "request_items_organization_request_fkey" FOREIGN KEY (organization_id, request_id) REFERENCES requests(organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "request_items_organization_id_key" ON request_items(organization_id, id);
CREATE UNIQUE INDEX "request_items_organization_request_order_key" ON request_items(organization_id, request_id, "order");
CREATE INDEX "request_items_organization_status_request_idx" ON request_items(organization_id, status, request_id);

CREATE TABLE "idempotency_records" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "operation" VARCHAR(80) NOT NULL,
  "key" VARCHAR(160) NOT NULL,
  "fingerprint" CHAR(64) NOT NULL,
  "result_request_id" UUID NOT NULL,
  "expires_at" TIMESTAMPTZ(3) NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "idempotency_records_pkey" PRIMARY KEY (id),
  CONSTRAINT "idempotency_records_operation_check" CHECK (operation <> '' AND operation !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT "idempotency_records_key_check" CHECK (key <> '' AND key !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT "idempotency_records_fingerprint_check" CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  CONSTRAINT "idempotency_records_expiry_check" CHECK (expires_at > created_at),
  CONSTRAINT "idempotency_records_organization_id_fkey" FOREIGN KEY (organization_id) REFERENCES organizations(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT "idempotency_records_organization_result_fkey" FOREIGN KEY (organization_id, result_request_id) REFERENCES requests(organization_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "idempotency_records_organization_operation_key" ON idempotency_records(organization_id, operation, key);
CREATE INDEX "idempotency_records_expiry_id_idx" ON idempotency_records(expires_at, id);
CREATE INDEX "idempotency_records_organization_result_idx" ON idempotency_records(organization_id, result_request_id);

COMMIT;
