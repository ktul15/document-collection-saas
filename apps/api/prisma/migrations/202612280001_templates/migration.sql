BEGIN;

CREATE TABLE "templates" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "name" VARCHAR(160) NOT NULL,
  "description" VARCHAR(4000),
  "archived_at" TIMESTAMPTZ(3),
  "revision" INTEGER NOT NULL DEFAULT 1,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "templates_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "templates_name_check" CHECK (name <> '' AND name !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT "templates_description_check" CHECK (description IS NULL OR (description <> '' AND description !~ '^[[:space:]]|[[:space:]]$')),
  CONSTRAINT "templates_revision_check" CHECK (revision >= 1),
  CONSTRAINT "templates_archive_check" CHECK (archived_at IS NULL OR archived_at >= created_at),
  CONSTRAINT "templates_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE RESTRICT
);

CREATE TABLE "template_items" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "organization_id" UUID NOT NULL,
  "template_id" UUID NOT NULL,
  "label" VARCHAR(160) NOT NULL,
  "instructions" VARCHAR(4000),
  "order" INTEGER NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "template_items_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "template_items_label_check" CHECK (label <> '' AND label !~ '^[[:space:]]|[[:space:]]$'),
  CONSTRAINT "template_items_instructions_check" CHECK (instructions IS NULL OR (instructions <> '' AND instructions !~ '^[[:space:]]|[[:space:]]$')),
  CONSTRAINT "template_items_order_check" CHECK ("order" BETWEEN 0 AND 99)
);

CREATE UNIQUE INDEX "templates_organization_id_key" ON "templates"("organization_id", "id");
CREATE INDEX "templates_organization_archive_name_id_idx" ON "templates"("organization_id", "archived_at", "name", "id");
CREATE UNIQUE INDEX "template_items_organization_id_key" ON "template_items"("organization_id", "id");
CREATE UNIQUE INDEX "template_items_organization_template_order_key" ON "template_items"("organization_id", "template_id", "order");
ALTER TABLE "template_items" ADD CONSTRAINT "template_items_organization_id_template_id_fkey"
  FOREIGN KEY ("organization_id", "template_id") REFERENCES "templates"("organization_id", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

COMMIT;
