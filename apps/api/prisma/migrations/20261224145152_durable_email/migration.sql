BEGIN;
-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "consumed_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_type" VARCHAR(40) NOT NULL,
    "logical_event_key" VARCHAR(160) NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "lease_expires_at" TIMESTAMPTZ(3),
    "claim_token" UUID,
    "content_hash" CHAR(64) NOT NULL,
    "payload" TEXT,
    "last_error_code" VARCHAR(40),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "organization_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,

    CONSTRAINT "notification_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account_notification_jobs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "event_type" VARCHAR(40) NOT NULL,
    "logical_event_key" VARCHAR(160) NOT NULL,
    "state" VARCHAR(16) NOT NULL DEFAULT 'PENDING',
    "scheduled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "lease_expires_at" TIMESTAMPTZ(3),
    "claim_token" UUID,
    "content_hash" CHAR(64) NOT NULL,
    "payload" TEXT,
    "last_error_code" VARCHAR(40),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),
    "user_id" UUID NOT NULL,
    "reset_token_id" UUID NOT NULL,

    CONSTRAINT "account_notification_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_token_hash_key" ON "password_reset_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_tokens_expires_at_idx" ON "password_reset_tokens"("expires_at");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_tokens_user_id_id_key" ON "password_reset_tokens"("user_id", "id");

-- CreateIndex
CREATE INDEX "notification_jobs_organization_id_state_created_at_id_idx" ON "notification_jobs"("organization_id", "state", "created_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "notification_jobs_organization_id_logical_event_key_key" ON "notification_jobs"("organization_id", "logical_event_key");

-- CreateIndex
CREATE UNIQUE INDEX "account_notification_jobs_reset_token_id_key" ON "account_notification_jobs"("reset_token_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_notification_jobs_logical_event_key_key" ON "account_notification_jobs"("logical_event_key");

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "notification_jobs" ADD CONSTRAINT "notification_jobs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_notification_jobs" ADD CONSTRAINT "account_notification_jobs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "account_notification_jobs" ADD CONSTRAINT "account_notification_jobs_user_id_reset_token_id_fkey" FOREIGN KEY ("user_id", "reset_token_id") REFERENCES "password_reset_tokens"("user_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "notification_jobs"
  ADD CONSTRAINT "notification_jobs_state_check" CHECK (state IN ('PENDING','PROCESSING','SENT','SKIPPED','FAILED','EXPIRED')),
  ADD CONSTRAINT "notification_jobs_attempt_check" CHECK (attempts >= 0 AND max_attempts BETWEEN 1 AND 10 AND attempts <= max_attempts),
  ADD CONSTRAINT "notification_jobs_key_check" CHECK (length(btrim(logical_event_key)) > 0 AND content_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "notification_jobs_expiry_check" CHECK (expires_at > created_at),
  ADD CONSTRAINT "notification_jobs_claim_check" CHECK ((state='PROCESSING' AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL AND attempts>0) OR (state<>'PROCESSING' AND claim_token IS NULL AND lease_expires_at IS NULL)),
  ADD CONSTRAINT "notification_jobs_payload_check" CHECK ((state IN ('PENDING','PROCESSING') AND payload IS NOT NULL AND octet_length(payload) BETWEEN 1 AND 4096 AND finished_at IS NULL) OR (state IN ('SENT','SKIPPED','FAILED','EXPIRED') AND payload IS NULL AND finished_at IS NOT NULL)),
  ADD CONSTRAINT "notification_jobs_error_check" CHECK (last_error_code IS NULL OR last_error_code IN ('SMTP_TEMPORARY','SMTP_PERMANENT','PAYLOAD_INVALID','UNSUPPORTED_EVENT','ATTEMPTS_EXHAUSTED','LEASE_EXPIRED'));
CREATE INDEX "notification_jobs_due_idx" ON "notification_jobs" (scheduled_at,id) WHERE state='PENDING';
CREATE INDEX "notification_jobs_lease_idx" ON "notification_jobs" (lease_expires_at,id) WHERE state='PROCESSING';
CREATE INDEX "notification_jobs_expiry_idx" ON "notification_jobs" (expires_at,id) WHERE state IN ('PENDING','PROCESSING');
CREATE INDEX "notification_jobs_terminal_idx" ON "notification_jobs" (finished_at,id) WHERE finished_at IS NOT NULL;

ALTER TABLE "account_notification_jobs"
  ADD CONSTRAINT "account_notification_jobs_state_check" CHECK (state IN ('PENDING','PROCESSING','SENT','SKIPPED','FAILED','EXPIRED')),
  ADD CONSTRAINT "account_notification_jobs_attempt_check" CHECK (attempts >= 0 AND max_attempts BETWEEN 1 AND 10 AND attempts <= max_attempts),
  ADD CONSTRAINT "account_notification_jobs_key_check" CHECK (length(btrim(logical_event_key)) > 0 AND content_hash ~ '^[0-9a-f]{64}$'),
  ADD CONSTRAINT "account_notification_jobs_expiry_check" CHECK (expires_at > created_at),
  ADD CONSTRAINT "account_notification_jobs_claim_check" CHECK ((state='PROCESSING' AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL AND attempts>0) OR (state<>'PROCESSING' AND claim_token IS NULL AND lease_expires_at IS NULL)),
  ADD CONSTRAINT "account_notification_jobs_payload_check" CHECK ((state IN ('PENDING','PROCESSING') AND payload IS NOT NULL AND octet_length(payload) BETWEEN 1 AND 4096 AND finished_at IS NULL) OR (state IN ('SENT','SKIPPED','FAILED','EXPIRED') AND payload IS NULL AND finished_at IS NOT NULL)),
  ADD CONSTRAINT "account_notification_jobs_error_check" CHECK (last_error_code IS NULL OR last_error_code IN ('SMTP_TEMPORARY','SMTP_PERMANENT','PAYLOAD_INVALID','UNSUPPORTED_EVENT','ATTEMPTS_EXHAUSTED','LEASE_EXPIRED'));
CREATE INDEX "account_notification_jobs_due_idx" ON "account_notification_jobs" (scheduled_at,id) WHERE state='PENDING';
CREATE INDEX "account_notification_jobs_lease_idx" ON "account_notification_jobs" (lease_expires_at,id) WHERE state='PROCESSING';
CREATE INDEX "account_notification_jobs_expiry_idx" ON "account_notification_jobs" (expires_at,id) WHERE state IN ('PENDING','PROCESSING');
CREATE INDEX "account_notification_jobs_terminal_idx" ON "account_notification_jobs" (finished_at,id) WHERE finished_at IS NOT NULL;

ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_event_check CHECK (event_type IN ('INVITATION','SYNTHETIC'));
ALTER TABLE account_notification_jobs ADD CONSTRAINT account_notification_jobs_event_check CHECK (event_type='PASSWORD_RESET');
ALTER TABLE password_reset_tokens ADD CONSTRAINT password_reset_tokens_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
ADD CONSTRAINT password_reset_tokens_expiry_check CHECK (expires_at>created_at);
CREATE INDEX account_notification_jobs_user_id_idx ON account_notification_jobs(user_id);
COMMIT;
