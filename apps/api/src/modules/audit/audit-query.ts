import { z } from 'zod';

export const auditActions = [
  'submission.uploaded',
  'request.created',
  'request.updated',
  'request.cancelled',
  'template.created',
  'template.updated',
  'template.archived',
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
  'SUBMISSION',
  'REQUEST',
  'TEMPLATE',
  'ORGANIZATION',
  'USER',
  'MEMBERSHIP',
  'CLIENT',
  'INVITATION',
] as const;
const integer = (fallback: number, min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/)
    .transform(Number)
    .pipe(z.number().int().min(min).max(max))
    .default(fallback);
const timestamp = z.iso
  .datetime()
  .refine((value) => Number(value.slice(0, 4)) >= 1);
export const auditQuerySchema = z
  .object({
    limit: integer(20, 1, 100),
    offset: integer(0, 0, 1000000),
    action: z.enum(auditActions).optional(),
    entityType: z.enum(auditEntities).optional(),
    from: timestamp.optional(),
    to: timestamp.optional(),
  })
  .strict()
  .refine((q) => !q.from || !q.to || Date.parse(q.from) <= Date.parse(q.to));
export type AuditQuery = z.infer<typeof auditQuerySchema>;
