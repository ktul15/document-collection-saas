import type { Prisma, PrismaClient } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import { resolveWorkspace } from '../../middleware/workspace-authorization.js';
import { writeAuditEvents } from '../audit/audit-writer.js';
import { lockUsers, type PresentedSession } from '../auth/session-store.js';
import { assertSession, lockOrganization } from '../orgs/org-store.js';
import type {
  CreateTemplateInput,
  EditTemplateInput,
  TemplatesQuery,
} from './template-schema.js';
import {
  findTemplate,
  lockTemplate,
  templateSelect,
  templatesWhere,
} from './template-store.js';

// Reserve the final PostgreSQL integer revision for archival.
const maximumRevision = 2147483647;

export function createTemplateService(db: PrismaClient) {
  async function authorize(
    tx: Prisma.TransactionClient,
    auth: PresentedSession,
    organizationId: string,
  ) {
    await assertSession(tx, auth);
    const scope = await resolveWorkspace(tx, auth.userId, organizationId);
    if (scope.role !== 'OWNER' && scope.role !== 'STAFF')
      throw new HttpError('FORBIDDEN');
  }
  async function read<T>(
    auth: PresentedSession,
    organizationId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return db.$transaction(
      async (tx) => {
        await authorize(tx, auth, organizationId);
        return work(tx);
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async function mutate<T>(
    auth: PresentedSession,
    organizationId: string,
    work: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return db.$transaction(async (tx) => {
      await authorize(tx, auth, organizationId);
      await lockUsers(tx, [auth.userId]);
      await lockOrganization(tx, organizationId);
      await authorize(tx, auth, organizationId);
      return work(tx);
    });
  }
  async function audit(
    tx: Prisma.TransactionClient,
    auth: PresentedSession,
    organizationId: string,
    id: string,
    action: 'template.created' | 'template.updated' | 'template.archived',
  ) {
    await writeAuditEvents(tx, [
      {
        organizationId,
        actorType: 'USER',
        actorId: auth.userId,
        action,
        entityType: 'TEMPLATE',
        entityId: id,
        metadata: {},
      },
    ]);
  }
  async function replaceItems(
    tx: Prisma.TransactionClient,
    organizationId: string,
    id: string,
    items: CreateTemplateInput['items'],
  ) {
    await tx.templateItem.deleteMany({
      where: { organizationId, templateId: id },
    });
    await tx.templateItem.createMany({
      data: items.map((item, order) => ({
        organizationId,
        templateId: id,
        label: item.label,
        instructions: item.instructions ?? null,
        order,
      })),
    });
  }
  return {
    list(
      auth: PresentedSession,
      organizationId: string,
      query: TemplatesQuery,
    ) {
      return read(auth, organizationId, async (tx) => {
        const where = templatesWhere(organizationId, query);
        const total = await tx.template.count({ where });
        const items = await tx.template.findMany({
          where,
          select: templateSelect,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          take: query.limit,
          skip: query.offset,
        });
        return { items, total, limit: query.limit, offset: query.offset };
      });
    },
    details(auth: PresentedSession, organizationId: string, id: string) {
      return read(auth, organizationId, async (tx) => ({
        template: await findTemplate(tx, organizationId, id),
      }));
    },
    create(
      auth: PresentedSession,
      organizationId: string,
      input: CreateTemplateInput,
    ) {
      return mutate(auth, organizationId, async (tx) => {
        const template = await tx.template.create({
          data: {
            organizationId,
            name: input.name,
            description: input.description ?? null,
          },
          select: { id: true },
        });
        await replaceItems(tx, organizationId, template.id, input.items);
        await audit(tx, auth, organizationId, template.id, 'template.created');
        return {
          template: await findTemplate(tx, organizationId, template.id),
        };
      });
    },
    edit(
      auth: PresentedSession,
      organizationId: string,
      id: string,
      input: EditTemplateInput,
    ) {
      return mutate(auth, organizationId, async (tx) => {
        const before = await lockTemplate(tx, organizationId, id);
        if (
          before.revision !== input.expectedRevision ||
          before.archivedAt ||
          before.revision >= maximumRevision - 1
        )
          throw new HttpError('TEMPLATE_CONFLICT');
        await tx.template.update({
          where: { organizationId_id: { organizationId, id } },
          data: {
            ...(input.name !== undefined ? { name: input.name } : {}),
            ...(input.description !== undefined
              ? { description: input.description }
              : {}),
            revision: { increment: 1 },
          },
        });
        if (input.items)
          await replaceItems(tx, organizationId, id, input.items);
        await audit(tx, auth, organizationId, id, 'template.updated');
        return { template: await findTemplate(tx, organizationId, id) };
      });
    },
    archive(auth: PresentedSession, organizationId: string, id: string) {
      return mutate(auth, organizationId, async (tx) => {
        const before = await lockTemplate(tx, organizationId, id);
        if (before.archivedAt) return { template: before };
        if (before.revision >= maximumRevision)
          throw new HttpError('TEMPLATE_CONFLICT');
        await tx.template.update({
          where: { organizationId_id: { organizationId, id } },
          data: { archivedAt: new Date(), revision: { increment: 1 } },
        });
        await audit(tx, auth, organizationId, id, 'template.archived');
        return { template: await findTemplate(tx, organizationId, id) };
      });
    },
  };
}
export type TemplateService = ReturnType<typeof createTemplateService>;
