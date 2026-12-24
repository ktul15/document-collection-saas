BEGIN;

-- CreateEnum
CREATE TYPE "audit_actor_type" AS ENUM ('USER', 'SYSTEM');

-- CreateTable
CREATE TABLE "audit_events" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "organization_id" UUID NOT NULL,
    "actor_type" "audit_actor_type" NOT NULL,
    "actor_id" UUID,
    "action" VARCHAR(80) NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "entity_id" UUID NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_events_organization_time_id_idx" ON "audit_events"("organization_id", "occurred_at", "id");

-- CreateIndex
CREATE INDEX "audit_events_actor_idx" ON "audit_events"("actor_id");

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "audit_events" ADD CONSTRAINT "audit_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Cross-field and JSON constraints are reviewed SQL, not representable in Prisma.
ALTER TABLE audit_events ADD CONSTRAINT audit_events_actor_check CHECK (
  (actor_type = 'USER' AND actor_id IS NOT NULL)
  OR (actor_type = 'SYSTEM' AND actor_id IS NULL)
);
ALTER TABLE audit_events ADD CONSTRAINT audit_events_action_check CHECK (action ~ '[^[:space:]]');
ALTER TABLE audit_events ADD CONSTRAINT audit_events_entity_type_check CHECK (entity_type ~ '[^[:space:]]');
ALTER TABLE audit_events ADD CONSTRAINT audit_events_metadata_object_check CHECK (jsonb_typeof(metadata) = 'object');
ALTER TABLE audit_events ADD CONSTRAINT audit_events_metadata_size_check CHECK (octet_length(metadata::text) <= 2048);

COMMIT;
