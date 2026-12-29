BEGIN;
ALTER TABLE memberships ADD CONSTRAINT memberships_organization_id_key UNIQUE (organization_id,id);
ALTER TABLE notification_jobs
  ADD COLUMN request_id uuid,
  ADD COLUMN recipient_membership_id uuid,
  DROP CONSTRAINT notification_jobs_event_check,
  ADD CONSTRAINT notification_jobs_event_check CHECK (event_type IN ('INVITATION','SYNTHETIC','NEW_REQUEST')),
  ADD CONSTRAINT notification_jobs_request_fkey FOREIGN KEY (organization_id,request_id) REFERENCES requests(organization_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT notification_jobs_recipient_fkey FOREIGN KEY (organization_id,recipient_membership_id) REFERENCES memberships(organization_id,id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  ADD CONSTRAINT notification_jobs_request_source_check CHECK (
    (event_type='NEW_REQUEST' AND request_id IS NOT NULL AND source_id=request_id AND recipient_membership_id IS NOT NULL)
    OR (event_type<>'NEW_REQUEST' AND request_id IS NULL AND recipient_membership_id IS NULL));
CREATE UNIQUE INDEX notification_jobs_request_recipient_key ON notification_jobs(organization_id,request_id,recipient_membership_id) WHERE event_type='NEW_REQUEST';
CREATE INDEX notification_jobs_recipient_idx ON notification_jobs(organization_id,recipient_membership_id) WHERE recipient_membership_id IS NOT NULL;
ALTER TABLE idempotency_records ADD COLUMN notification_status varchar(24) NOT NULL DEFAULT 'EMAIL_UNAVAILABLE',
  ADD CONSTRAINT idempotency_records_notification_status_check CHECK (notification_status IN ('QUEUED','NO_RECIPIENT','EMAIL_UNAVAILABLE'));
COMMIT;
