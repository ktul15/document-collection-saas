import { z } from 'zod';

export const auditActions = [
  'request.created',
  'request.updated',
  'request.cancelled',
  'auth.owner_registered',
  'auth.login_succeeded',
  'auth.logout_succeeded',
  'auth.session_replaced',
  'auth.password_reset',
  'workspace.settings_updated',
  'membership.revoked',
  'client.created',
  'client.updated',
  'client.archived',
  'client.reactivated',
  'invitation.created',
  'invitation.revoked',
  'invitation.accepted',
] as const;
export const auditEntities = [
  'REQUEST',
  'ORGANIZATION',
  'USER',
  'MEMBERSHIP',
  'CLIENT',
  'INVITATION',
] as const;
export const auditEventSchema = z.object({
  id: z.uuid(),
  occurredAt: z.iso.datetime(),
  actorType: z.enum(['USER', 'SYSTEM']),
  actorId: z.uuid().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.uuid(),
  metadata: z.record(z.string(), z.union([z.boolean(), z.string()])),
});
