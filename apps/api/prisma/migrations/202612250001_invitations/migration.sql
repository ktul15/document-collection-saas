BEGIN;
CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  normalized_email varchar(320) NOT NULL,
  role membership_role NOT NULL,
  client_id uuid,
  token_hash char(64) NOT NULL UNIQUE,
  expires_at timestamptz(3) NOT NULL,
  consumed_at timestamptz(3),
  revoked_at timestamptz(3),
  created_at timestamptz(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE (organization_id,id),
  FOREIGN KEY (organization_id,client_id) REFERENCES clients(organization_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  CONSTRAINT invitations_role_client_check CHECK ((role='STAFF' AND client_id IS NULL) OR (role='CLIENT' AND client_id IS NOT NULL)),
  CONSTRAINT invitations_email_check CHECK (normalized_email=lower(btrim(normalized_email)) AND length(normalized_email)>0),
  CONSTRAINT invitations_hash_check CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  CONSTRAINT invitations_expiry_check CHECK (expires_at>created_at),
  CONSTRAINT invitations_terminal_check CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);
CREATE INDEX invitations_organization_id_created_at_id_idx ON invitations(organization_id,created_at,id);
-- Expired pending issuances must also be explicitly revoked before reissue.
CREATE UNIQUE INDEX invitations_pending_email_key ON invitations(organization_id,normalized_email) WHERE consumed_at IS NULL AND revoked_at IS NULL;
ALTER TABLE notification_jobs ADD COLUMN invitation_id uuid;
-- No invitation producer existed before this migration. Unexpected legacy INVITATION
-- rows require deliberate reconciliation; never silently orphan source references.
UPDATE notification_jobs SET invitation_id=source_id WHERE event_type='INVITATION';
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_invitation_fkey
  FOREIGN KEY (organization_id,invitation_id) REFERENCES invitations(organization_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT;
ALTER TABLE notification_jobs ADD CONSTRAINT notification_jobs_invitation_source_check
  CHECK ((event_type='INVITATION' AND invitation_id IS NOT NULL AND invitation_id=source_id) OR (event_type<>'INVITATION' AND invitation_id IS NULL));
COMMIT;
