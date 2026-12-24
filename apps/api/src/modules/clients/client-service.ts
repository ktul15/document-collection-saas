import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import { resolveWorkspace } from '../../middleware/workspace-authorization.js';
import { writeAuditEvents } from '../audit/audit-writer.js';
import { lockUsers, type PresentedSession } from '../auth/session-store.js';
import { assertSession, lockOrganization } from '../orgs/org-store.js';
import type {
  CreateClientInput,
  EditClientInput,
  ClientsQuery,
  ContactsQuery,
} from './client-schema.js';
import {
  clientSelect,
  safeClientSelect,
  contactSelect,
  clientsWhere,
  findClient,
} from './client-store.js';

function requireManager(role: string) {
  if (role !== 'OWNER' && role !== 'STAFF') throw new HttpError('FORBIDDEN');
}
function metadataData(input: EditClientInput) {
  return {
    ...(input.businessName !== undefined
      ? { businessName: input.businessName }
      : {}),
    ...(input.referenceCode !== undefined
      ? { referenceCode: input.referenceCode }
      : {}),
    ...(input.contactName !== undefined
      ? { contactName: input.contactName }
      : {}),
    ...(input.contactEmail !== undefined
      ? { contactEmail: input.contactEmail }
      : {}),
    ...(input.contactPhone !== undefined
      ? { contactPhone: input.contactPhone }
      : {}),
    ...(input.internalNotes !== undefined
      ? { internalNotes: input.internalNotes }
      : {}),
  };
}
export function createClientService(db: PrismaClient) {
  async function read<T>(
    auth: PresentedSession,
    organizationId: string,
    work: (
      tx: Prisma.TransactionClient,
      scope: Awaited<ReturnType<typeof resolveWorkspace>>,
    ) => Promise<T>,
  ) {
    return db.$transaction(
      async (tx) => {
        await assertSession(tx, auth);
        const scope = await resolveWorkspace(tx, auth.userId, organizationId);
        return work(tx, scope);
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async function mutate<T>(
    auth: PresentedSession,
    organizationId: string,
    id: string | undefined,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return db.$transaction(async (tx) => {
      await assertSession(tx, auth);
      requireManager(
        (await resolveWorkspace(tx, auth.userId, organizationId)).role,
      );
      if (id) await findClient(tx, organizationId, id);
      await lockUsers(tx, [auth.userId]);
      await lockOrganization(tx, organizationId);
      await assertSession(tx, auth);
      requireManager(
        (await resolveWorkspace(tx, auth.userId, organizationId)).role,
      );
      return work(tx);
    });
  }
  return {
    list(auth: PresentedSession, organizationId: string, query: ClientsQuery) {
      return read(auth, organizationId, async (tx, scope) => {
        requireManager(scope.role);
        const where = clientsWhere(organizationId, query);
        const total = await tx.client.count({ where });
        const items = await tx.client.findMany({
          where,
          select: clientSelect,
          orderBy: [{ businessName: 'asc' }, { id: 'asc' }],
          take: query.limit,
          skip: query.offset,
        });
        return { items, total, limit: query.limit, offset: query.offset };
      });
    },
    details(auth: PresentedSession, organizationId: string, id: string) {
      return read(auth, organizationId, async (tx, scope) => {
        if (scope.role !== 'CLIENT')
          return { client: await findClient(tx, organizationId, id) };
        const client = await tx.client.findFirst({
          where: {
            organizationId,
            id,
            AND: { id: scope.clientId },
            archivedAt: null,
          },
          select: safeClientSelect,
        });
        if (!client) throw new HttpError('NOT_FOUND');
        return { client };
      });
    },
    contacts(
      auth: PresentedSession,
      organizationId: string,
      id: string,
      query: ContactsQuery,
    ) {
      return read(auth, organizationId, async (tx, scope) => {
        requireManager(scope.role);
        await findClient(tx, organizationId, id);
        const where: Prisma.MembershipWhereInput = {
          organizationId,
          clientId: id,
          role: 'CLIENT',
          ...(query.status === 'all' ? {} : { status: query.status }),
        };
        const total = await tx.membership.count({ where });
        const items = await tx.membership.findMany({
          where,
          select: contactSelect,
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: query.limit,
          skip: query.offset,
        });
        return { items, total, limit: query.limit, offset: query.offset };
      });
    },
    create(
      auth: PresentedSession,
      organizationId: string,
      input: CreateClientInput,
    ) {
      return mutate(auth, organizationId, undefined, async (tx) => {
        const client = await tx.client.create({
          data: {
            organizationId,
            ...metadataData(input),
            businessName: input.businessName,
          },
          select: clientSelect,
        });
        await writeAuditEvents(tx, [
          {
            organizationId,
            actorType: 'USER',
            actorId: auth.userId,
            action: 'client.created',
            entityType: 'CLIENT',
            entityId: client.id,
            metadata: {},
          },
        ]);
        return { client };
      });
    },
    edit(
      auth: PresentedSession,
      organizationId: string,
      id: string,
      input: EditClientInput,
    ) {
      return mutate(auth, organizationId, id, async (tx) => {
        const before = await findClient(tx, organizationId, id);
        const metadata = {
          businessNameChanged:
            input.businessName !== undefined &&
            input.businessName !== before.businessName,
          referenceCodeChanged:
            input.referenceCode !== undefined &&
            input.referenceCode !== before.referenceCode,
          contactNameChanged:
            input.contactName !== undefined &&
            input.contactName !== before.contactName,
          contactEmailChanged:
            input.contactEmail !== undefined &&
            input.contactEmail !== before.contactEmail,
          contactPhoneChanged:
            input.contactPhone !== undefined &&
            input.contactPhone !== before.contactPhone,
          internalNotesChanged:
            input.internalNotes !== undefined &&
            input.internalNotes !== before.internalNotes,
        };
        if (!Object.values(metadata).some(Boolean)) return { client: before };
        const changed = await tx.client.updateMany({
          where: { organizationId, id },
          data: metadataData(input),
        });
        if (changed.count !== 1) throw new HttpError('NOT_FOUND');
        await writeAuditEvents(tx, [
          {
            organizationId,
            actorType: 'USER',
            actorId: auth.userId,
            action: 'client.updated',
            entityType: 'CLIENT',
            entityId: id,
            metadata,
          },
        ]);
        return { client: await findClient(tx, organizationId, id) };
      });
    },
    setArchived(
      auth: PresentedSession,
      organizationId: string,
      id: string,
      archived: boolean,
    ) {
      return mutate(auth, organizationId, id, async (tx) => {
        const before = await findClient(tx, organizationId, id);
        if ((before.archivedAt !== null) === archived)
          return { client: before };
        const changed = await tx.client.updateMany({
          where: {
            organizationId,
            id,
            archivedAt: archived ? null : { not: null },
          },
          data: { archivedAt: archived ? new Date() : null },
        });
        if (changed.count !== 1) throw new HttpError('NOT_FOUND');
        await writeAuditEvents(tx, [
          {
            organizationId,
            actorType: 'USER',
            actorId: auth.userId,
            action: archived ? 'client.archived' : 'client.reactivated',
            entityType: 'CLIENT',
            entityId: id,
            metadata: {},
          },
        ]);
        return { client: await findClient(tx, organizationId, id) };
      });
    },
  };
}
export type ClientService = ReturnType<typeof createClientService>;
