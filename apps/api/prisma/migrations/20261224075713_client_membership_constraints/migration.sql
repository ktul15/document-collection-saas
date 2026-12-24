BEGIN;

-- AlterTable
ALTER TABLE "memberships" ADD COLUMN     "client_id" UUID;

-- CreateTable
CREATE TABLE "clients" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "business_name" VARCHAR(160) NOT NULL,
    "reference_code" VARCHAR(80),
    "contact_name" VARCHAR(120),
    "contact_email" VARCHAR(320),
    "contact_phone" VARCHAR(64),
    "internal_notes" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "clients_organization_archive_name_idx" ON "clients"("organization_id", "archived_at", "business_name");

-- CreateIndex
CREATE UNIQUE INDEX "clients_organization_id_key" ON "clients"("organization_id", "id");

-- CreateIndex
CREATE INDEX "memberships_organization_client_idx" ON "memberships"("organization_id", "client_id");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_organization_id_client_id_fkey" FOREIGN KEY ("organization_id", "client_id") REFERENCES "clients"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

ALTER TABLE "memberships" ADD CONSTRAINT "memberships_role_client_check" CHECK (
  (role = 'CLIENT' AND client_id IS NOT NULL)
  OR (role IN ('OWNER', 'STAFF') AND client_id IS NULL)
);
ALTER TABLE "clients" ADD CONSTRAINT "clients_business_name_check" CHECK (business_name ~ '[^[:space:]]');
ALTER TABLE "clients" ADD CONSTRAINT "clients_reference_code_check" CHECK (reference_code IS NULL OR reference_code ~ '[^[:space:]]');
ALTER TABLE "clients" ADD CONSTRAINT "clients_contact_name_check" CHECK (contact_name IS NULL OR contact_name ~ '[^[:space:]]');
ALTER TABLE "clients" ADD CONSTRAINT "clients_contact_email_check" CHECK (contact_email IS NULL OR contact_email ~ '[^[:space:]]');
ALTER TABLE "clients" ADD CONSTRAINT "clients_contact_phone_check" CHECK (contact_phone IS NULL OR contact_phone ~ '[^[:space:]]');
ALTER TABLE "clients" ADD CONSTRAINT "clients_internal_notes_check" CHECK (internal_notes IS NULL OR internal_notes ~ '[^[:space:]]');
ALTER TABLE "clients" ADD CONSTRAINT "clients_internal_notes_length_check" CHECK (length(internal_notes) <= 8000);

COMMIT;
