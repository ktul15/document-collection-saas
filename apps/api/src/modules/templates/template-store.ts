import type { Prisma } from '../../generated/prisma/client.js';
import { HttpError } from '../../middleware/errors.js';
import type { TemplatesQuery } from './template-schema.js';

export const templateSelect = {
  id: true,
  name: true,
  description: true,
  archivedAt: true,
  revision: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.TemplateSelect;
export const templateDetailSelect = {
  ...templateSelect,
  items: {
    select: { id: true, label: true, instructions: true, order: true },
    orderBy: { order: 'asc' },
  },
} satisfies Prisma.TemplateSelect;
export async function findTemplate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  id: string,
) {
  const template = await tx.template.findFirst({
    where: { organizationId, id },
    select: templateDetailSelect,
  });
  if (!template) throw new HttpError('NOT_FOUND');
  return template;
}
// Writers and future snapshot producers must lock User -> Organization -> Template,
// then read content/active state in this same transaction. Never snapshot a prior read.
export async function lockTemplate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  id: string,
) {
  await tx.$queryRaw`SELECT id FROM templates WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  return findTemplate(tx, organizationId, id);
}
export async function requireActiveTemplate(
  tx: Prisma.TransactionClient,
  organizationId: string,
  id: string,
) {
  const template = await lockTemplate(tx, organizationId, id);
  if (template.archivedAt) throw new HttpError('NOT_FOUND');
  return template;
}
export function templatesWhere(
  organizationId: string,
  query: TemplatesQuery,
): Prisma.TemplateWhereInput {
  const search = query.search.replace(/[\\%_]/g, '\\$&');
  return {
    organizationId,
    ...(query.status === 'active'
      ? { archivedAt: null }
      : query.status === 'archived'
        ? { archivedAt: { not: null } }
        : {}),
    ...(search ? { name: { contains: search, mode: 'insensitive' } } : {}),
  };
}
