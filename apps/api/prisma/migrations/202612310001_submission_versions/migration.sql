BEGIN;
-- CreateEnum
CREATE TYPE "submission_status" AS ENUM ('PENDING_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "upload_intent_state" AS ENUM ('UPLOADING', 'COMMITTED', 'CLEANUP_PENDING', 'CLEANING', 'DELETED', 'FAILED');

-- AlterTable
ALTER TABLE "request_items" ADD COLUMN     "current_submission_id" UUID;

-- CreateTable
CREATE TABLE "upload_intents" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "client_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "uploader_id" UUID NOT NULL,
    "storage_key" VARCHAR(200) NOT NULL,
    "state" "upload_intent_state" NOT NULL DEFAULT 'UPLOADING',
    "claim_token" UUID,
    "lease_expires_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "upload_intents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "submissions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "upload_intent_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "original_filename" VARCHAR(255) NOT NULL,
    "media_type" VARCHAR(40) NOT NULL,
    "size_bytes" BIGINT NOT NULL,
    "uploader_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "submission_status" NOT NULL DEFAULT 'PENDING_REVIEW',
    "reviewer_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "rejection_reason" VARCHAR(4000),

    CONSTRAINT "submissions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "upload_intents_storage_key_key" ON "upload_intents"("storage_key");

-- CreateIndex
CREATE INDEX "upload_intents_cleanup_idx" ON "upload_intents"("state", "next_attempt_at", "id");

-- CreateIndex
CREATE INDEX "upload_intents_lease_idx" ON "upload_intents"("state", "lease_expires_at", "id");

-- CreateIndex
CREATE INDEX "upload_intents_expiry_idx" ON "upload_intents"("state", "expires_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "upload_intents_scope_id_key" ON "upload_intents"("organization_id", "request_id", "item_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "submissions_upload_intent_key" ON "submissions"("upload_intent_id");

-- CreateIndex
CREATE INDEX "submissions_history_idx" ON "submissions"("organization_id", "item_id", "submitted_at", "id");

-- CreateIndex
CREATE INDEX "submissions_review_idx" ON "submissions"("organization_id", "status", "submitted_at", "id");

-- CreateIndex
CREATE UNIQUE INDEX "submissions_scope_intent_key" ON "submissions"("organization_id", "request_id", "item_id", "upload_intent_id");

-- CreateIndex
CREATE UNIQUE INDEX "submissions_item_version_key" ON "submissions"("organization_id", "item_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "submissions_scope_id_key" ON "submissions"("organization_id", "request_id", "item_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "requests_organization_client_id_key" ON "requests"("organization_id", "client_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "request_items_organization_request_id_key" ON "request_items"("organization_id", "request_id", "id");

-- AddForeignKey
ALTER TABLE "request_items" ADD CONSTRAINT "request_items_current_submission_fkey" FOREIGN KEY ("organization_id", "request_id", "id", "current_submission_id") REFERENCES "submissions"("organization_id", "request_id", "item_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "upload_intents" ADD CONSTRAINT "upload_intents_request_fkey" FOREIGN KEY ("organization_id", "client_id", "request_id") REFERENCES "requests"("organization_id", "client_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "upload_intents" ADD CONSTRAINT "upload_intents_item_fkey" FOREIGN KEY ("organization_id", "request_id", "item_id") REFERENCES "request_items"("organization_id", "request_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "upload_intents" ADD CONSTRAINT "upload_intents_uploader_id_fkey" FOREIGN KEY ("uploader_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_item_fkey" FOREIGN KEY ("organization_id", "request_id", "item_id") REFERENCES "request_items"("organization_id", "request_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_intent_fkey" FOREIGN KEY ("organization_id", "request_id", "item_id", "upload_intent_id") REFERENCES "upload_intents"("organization_id", "request_id", "item_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_uploader_id_fkey" FOREIGN KEY ("uploader_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "submissions" ADD CONSTRAINT "submissions_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Preserve M3 rows: current identity is nullable; do not fabricate submissions.
ALTER TABLE submissions ADD CONSTRAINT submissions_metadata_check CHECK (
  version >= 1 AND size_bytes > 0 AND original_filename <> '' AND
  media_type IN ('application/pdf', 'image/jpeg', 'image/png')
);
ALTER TABLE submissions ADD CONSTRAINT submissions_review_check CHECK (
  (status = 'PENDING_REVIEW' AND reviewer_id IS NULL AND reviewed_at IS NULL AND rejection_reason IS NULL) OR
  (status = 'APPROVED' AND reviewer_id IS NOT NULL AND reviewed_at >= submitted_at AND rejection_reason IS NULL) OR
  (status = 'REJECTED' AND reviewer_id IS NOT NULL AND reviewed_at >= submitted_at AND
    rejection_reason IS NOT NULL AND rejection_reason <> '' AND rejection_reason !~ '^[[:space:]]|[[:space:]]$')
);
-- Explicit IS NOT NULL is necessary because SQL CHECK permits unknown.
ALTER TABLE submissions ADD CONSTRAINT submissions_review_time_check CHECK (status = 'PENDING_REVIEW' OR reviewed_at IS NOT NULL);
ALTER TABLE upload_intents ADD CONSTRAINT upload_intents_metadata_check CHECK (
  storage_key ~ '^[a-zA-Z0-9/_-]{1,200}$' AND expires_at > created_at AND attempts >= 0
);
ALTER TABLE upload_intents ADD CONSTRAINT upload_intents_lease_check CHECK (
  (state IN ('UPLOADING', 'CLEANING') AND claim_token IS NOT NULL AND lease_expires_at IS NOT NULL AND lease_expires_at > created_at) OR
  (state NOT IN ('UPLOADING', 'CLEANING') AND claim_token IS NULL AND lease_expires_at IS NULL)
);

CREATE FUNCTION protect_submission_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE intent upload_intents;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF (to_jsonb(NEW) - ARRAY['status','reviewer_id','reviewed_at','rejection_reason']) IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['status','reviewer_id','reviewed_at','rejection_reason']) OR
       OLD.status <> 'PENDING_REVIEW' OR NEW.status NOT IN ('APPROVED','REJECTED') THEN
      RAISE EXCEPTION 'Immutable submission history' USING ERRCODE = '23514';
    END IF;
  ELSE
    SELECT * INTO intent FROM upload_intents WHERE id = NEW.upload_intent_id FOR UPDATE;
    IF intent.state IS DISTINCT FROM 'UPLOADING' OR intent.uploader_id IS DISTINCT FROM NEW.uploader_id OR
       intent.lease_expires_at <= clock_timestamp() OR NEW.status <> 'PENDING_REVIEW' THEN
      RAISE EXCEPTION 'Upload intent is not publishable' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER submissions_history_guard BEFORE INSERT OR UPDATE ON submissions
FOR EACH ROW EXECUTE FUNCTION protect_submission_history();

CREATE FUNCTION protect_upload_intent() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.id, NEW.organization_id, NEW.client_id, NEW.request_id, NEW.item_id, NEW.uploader_id, NEW.storage_key, NEW.created_at, NEW.expires_at)
    IS DISTINCT FROM (OLD.id, OLD.organization_id, OLD.client_id, OLD.request_id, OLD.item_id, OLD.uploader_id, OLD.storage_key, OLD.created_at, OLD.expires_at) THEN
    RAISE EXCEPTION 'Immutable upload identity' USING ERRCODE = '23514';
  END IF;
  IF NEW.state <> 'COMMITTED' AND EXISTS (SELECT 1 FROM submissions WHERE upload_intent_id = OLD.id) THEN
    RAISE EXCEPTION 'Referenced object cannot be cleaned' USING ERRCODE = '23514';
  END IF;
  IF OLD.state IN ('COMMITTED','DELETED') OR
     (NEW.state <> OLD.state AND NOT (
       (OLD.state = 'UPLOADING' AND NEW.state IN ('COMMITTED','CLEANUP_PENDING')) OR
       (OLD.state IN ('CLEANUP_PENDING','FAILED') AND NEW.state = 'CLEANING') OR
       (OLD.state = 'CLEANING' AND NEW.state IN ('DELETED','CLEANUP_PENDING','FAILED')))) THEN
    RAISE EXCEPTION 'Invalid upload transition' USING ERRCODE = '23514';
  END IF;
  IF NEW.state = 'COMMITTED' AND NOT EXISTS (SELECT 1 FROM submissions WHERE upload_intent_id = OLD.id) THEN
    RAISE EXCEPTION 'Committed upload requires submission' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER upload_intents_guard BEFORE UPDATE ON upload_intents
FOR EACH ROW EXECUTE FUNCTION protect_upload_intent();

COMMIT;
