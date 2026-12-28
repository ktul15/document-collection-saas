import { readAuditPage } from '../audit/audit-reader.js';
import type { AuditQuery } from '../audit/audit-query.js';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import {
  requireOwner,
  requireRevocation,
  resolveWorkspace,
} from '../../middleware/workspace-authorization.js';
import { writeAuditEvents } from '../audit/audit-writer.js';
import { lockUsers, type PresentedSession } from '../auth/session-store.js';
import type { MembersQuery, SettingsInput } from './org-schema.js';
import {
  assertSession,
  lockOrganization,
  memberSelect,
  organizationSelect,
} from './org-store.js';

export function createOrganizationService(client: PrismaClient) {
  return {
    auditEvents(
      auth: PresentedSession,
      organizationId: string,
      query: AuditQuery,
    ) {
      return client.$transaction(
        async (tx) => {
          await assertSession(tx, auth);
          const scope = await resolveWorkspace(tx, auth.userId, organizationId);
          requireOwner(scope.role);
          return readAuditPage(tx, organizationId, query);
        },
        { isolationLevel: 'RepeatableRead' },
      );
    },
    details(auth: PresentedSession, organizationId: string) {
      return client.$transaction(
        async (tx) => {
          await assertSession(tx, auth);
          const scope = await resolveWorkspace(tx, auth.userId, organizationId);
          const org = await tx.organization.findUniqueOrThrow({
            where: { id: organizationId },
            select: organizationSelect,
          });
          return {
            organization:
              scope.role === 'OWNER'
                ? org
                : { id: org.id, name: org.name, timezone: org.timezone },
            membership: {
              id: scope.id,
              role: scope.role,
              clientId: scope.clientId,
            },
          };
        },
        { isolationLevel: 'RepeatableRead' },
      );
    },
    members(
      auth: PresentedSession,
      organizationId: string,
      query: MembersQuery,
    ) {
      return client.$transaction(
        async (tx) => {
          await assertSession(tx, auth);
          const scope = await resolveWorkspace(tx, auth.userId, organizationId);
          requireOwner(scope.role);
          const where = {
            organizationId,
            ...(query.role ? { role: query.role } : {}),
            ...(query.status ? { status: query.status } : {}),
          };
          const total = await tx.membership.count({ where });
          const items = await tx.membership.findMany({
            where,
            select: memberSelect,
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            take: query.limit,
            skip: query.offset,
          });
          return { items, total, limit: query.limit, offset: query.offset };
        },
        { isolationLevel: 'RepeatableRead' },
      );
    },
    settings(
      auth: PresentedSession,
      organizationId: string,
      input: SettingsInput,
    ) {
      return client.$transaction(async (tx) => {
        // Reject known denials before acquiring another workspace's mutation locks.
        await assertSession(tx, auth);
        const initialScope = await resolveWorkspace(
          tx,
          auth.userId,
          organizationId,
        );
        requireOwner(initialScope.role);
        await lockUsers(tx, [auth.userId]);
        await lockOrganization(tx, organizationId);
        await assertSession(tx, auth);
        const scope = await resolveWorkspace(tx, auth.userId, organizationId);
        requireOwner(scope.role);
        const before = await tx.organization.findUniqueOrThrow({
          where: { id: organizationId },
          select: organizationSelect,
        });
        const metadata = {
          nameChanged: input.name !== undefined && input.name !== before.name,
          timezoneChanged:
            input.timezone !== undefined && input.timezone !== before.timezone,
          remindersEnabledChanged:
            input.remindersEnabled !== undefined &&
            input.remindersEnabled !== before.remindersEnabled,
        };
        if (!Object.values(metadata).some(Boolean))
          return { organization: before };
        const organization = await tx.organization.update({
          where: { id: organizationId },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.timezone !== undefined
              ? { timezone: input.timezone }
              : {}),
            ...(input.remindersEnabled !== undefined
              ? { remindersEnabled: input.remindersEnabled }
              : {}),
          },
          select: organizationSelect,
        });
        await writeAuditEvents(tx, [
          {
            organizationId,
            actorType: 'USER',
            actorId: auth.userId,
            action: 'workspace.settings_updated',
            entityType: 'ORGANIZATION',
            entityId: organizationId,
            metadata,
          },
        ]);
        return { organization };
      });
    },
    revoke(
      auth: PresentedSession,
      organizationId: string,
      membershipId: string,
    ) {
      return client.$transaction(async (tx) => {
        await assertSession(tx, auth);
        const initialScope = await resolveWorkspace(
          tx,
          auth.userId,
          organizationId,
        );
        if (initialScope.role === 'CLIENT') throw new HttpError('FORBIDDEN');
        // Early checks avoid locks for known denials. Recheck all state after locks.
        const initial = await tx.membership.findFirst({
          where: { id: membershipId, organizationId },
          select: { userId: true, role: true },
        });
        if (!initial) throw new HttpError('NOT_FOUND');
        requireRevocation(initialScope.role, initial.role);
        await lockUsers(tx, [auth.userId, initial.userId]);
        await lockOrganization(tx, organizationId);
        await assertSession(tx, auth);
        const scope = await resolveWorkspace(tx, auth.userId, organizationId);
        if (scope.role === 'CLIENT') throw new HttpError('FORBIDDEN');
        const target = await tx.membership.findFirst({
          where: { id: membershipId, organizationId },
        });
        if (!target || initial.userId !== target.userId)
          throw new HttpError('NOT_FOUND');
        requireRevocation(scope.role, target.role);
        if (target.role === 'OWNER') {
          const owners = await tx.membership.count({
            where: { organizationId, role: 'OWNER', status: 'ACTIVE' },
          });
          if (target.status === 'ACTIVE' && owners <= 1)
            throw new HttpError('LAST_OWNER_REQUIRED');
          throw new HttpError('FORBIDDEN');
        }
        if (target.status === 'REVOKED') return;
        const changed = await tx.membership.updateMany({
          where: { id: membershipId, organizationId, status: 'ACTIVE' },
          data: { status: 'REVOKED' },
        });
        if (changed.count !== 1) throw new HttpError('NOT_FOUND');
        await writeAuditEvents(tx, [
          {
            organizationId,
            actorType: 'USER',
            actorId: auth.userId,
            action: 'membership.revoked',
            entityType: 'MEMBERSHIP',
            entityId: target.id,
            metadata: { role: target.role },
          },
        ]);
      });
    },
  };
}
export type OrganizationService = ReturnType<typeof createOrganizationService>;
