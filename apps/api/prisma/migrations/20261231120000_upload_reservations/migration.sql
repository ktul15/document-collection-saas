BEGIN;
-- Existing intents conservatively retain the MVP cap as their reservation.
ALTER TABLE upload_intents ADD COLUMN reserved_bytes INTEGER NOT NULL DEFAULT 20971520;
ALTER TABLE upload_intents ADD CONSTRAINT upload_intents_reserved_bytes_check
  CHECK (reserved_bytes BETWEEN 1 AND 20971520);
CREATE INDEX upload_intents_user_created_idx ON upload_intents(uploader_id, created_at);
CREATE INDEX upload_intents_org_created_idx ON upload_intents(organization_id, created_at);
COMMIT;
