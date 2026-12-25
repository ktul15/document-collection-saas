import { Prisma, type PrismaClient } from '../../generated/prisma/client.js';
import type { RuntimeConfig } from '../../config/environment.js';
import { HttpError } from '../../middleware/errors.js';
import { resolveWorkspace } from '../../middleware/workspace-authorization.js';
import { writeAuditEvents } from '../audit/audit-writer.js';
import { hashPassword } from '../auth/password.js';
import {
  createPasswordWork,
  type PasswordWork,
} from '../auth/password-work.js';
import {
  lockUsers,
  revokePresented,
  type PresentedSession,
} from '../auth/session-store.js';
import { createSessionGrant, hashSessionToken } from '../auth/session-token.js';
import { requireActiveClient } from '../clients/client-store.js';
import { enqueueTenantNotification } from '../notifications/store.js';
import { assertSession, lockOrganization } from '../orgs/org-store.js';
import { compatible, invitationSelect } from './invitation-store.js';
import type {
  CreateInvitationInput,
  AcceptInvitationInput,
  InvitationsQuery,
} from './invitation-schema.js';

type Target = {
  email: string;
  role: 'STAFF' | 'CLIENT';
  clientId: string | null;
};
function invalid(): never {
  throw new HttpError('INVITATION_INVALID');
}
function canManage(actorRole: string, targetRole: string) {
  if (
    actorRole !== 'OWNER' &&
    !(actorRole === 'STAFF' && targetRole === 'CLIENT')
  )
    throw new HttpError('FORBIDDEN');
}
export function createInvitationService(
  db: PrismaClient,
  config: Pick<RuntimeConfig, 'email' | 'sessionTtlSeconds'>,
  work: PasswordWork = createPasswordWork(),
  hash: (password: string) => Promise<string> = hashPassword,
) {
  async function authority(
    tx: Prisma.TransactionClient,
    auth: PresentedSession,
    organizationId: string,
    role: string,
  ) {
    await assertSession(tx, auth);
    canManage(
      (await resolveWorkspace(tx, auth.userId, organizationId)).role,
      role,
    );
  }
  async function audit(
    tx: Prisma.TransactionClient,
    organizationId: string,
    actorId: string,
    id: string,
    action: 'invitation.created' | 'invitation.revoked' | 'invitation.accepted',
  ) {
    await writeAuditEvents(tx, [
      {
        organizationId,
        actorType: 'USER',
        actorId,
        action,
        entityType: 'INVITATION',
        entityId: id,
        metadata: {},
      },
    ]);
  }
  async function targetEligible(
    tx: Prisma.TransactionClient,
    organizationId: string,
    target: Target,
  ) {
    if (target.clientId)
      await requireActiveClient(tx, { organizationId }, target.clientId);
    const user = await tx.user.findUnique({
      where: { email: target.email },
      include: {
        memberships: { where: { organizationId } },
      },
    });
    if (
      user &&
      (user.status !== 'ACTIVE' ||
        !compatible(user.memberships[0] ?? null, target))
    )
      throw new HttpError('INVITATION_CONFLICT');
  }
  async function issue(
    tx: Prisma.TransactionClient,
    auth: PresentedSession,
    organizationId: string,
    target: Target,
  ) {
    await targetEligible(tx, organizationId, target);
    const grant = createSessionGrant(7 * 86400);
    const invitation = await tx.invitation.create({
      data: {
        organizationId,
        ...target,
        tokenHash: grant.tokenHash,
        expiresAt: grant.expiresAt,
      },
      select: invitationSelect,
    });
    await audit(
      tx,
      organizationId,
      auth.userId,
      invitation.id,
      'invitation.created',
    );
    await enqueueTenantNotification(tx, config.email, {
      scopeId: organizationId,
      sourceId: invitation.id,
      eventType: 'INVITATION',
      logicalEventKey: `invitation:${invitation.id}`,
      expiresAt: invitation.expiresAt,
      payload: { recipient: target.email, token: grant.token },
    });
    return { invitation };
  }
  async function manage<T>(
    auth: PresentedSession,
    organizationId: string,
    role: string,
    recipientEmail: string,
    action: (tx: Prisma.TransactionClient) => Promise<T>,
  ) {
    return db.$transaction(async (tx) => {
      await authority(tx, auth, organizationId, role);
      const recipient = await tx.user.findUnique({
        where: { email: recipientEmail },
        select: { id: true },
      });
      await lockUsers(tx, [auth.userId, ...(recipient ? [recipient.id] : [])]);
      await lockOrganization(tx, organizationId);
      await authority(tx, auth, organizationId, role);
      return action(tx);
    });
  }
  async function find(
    auth: PresentedSession,
    organizationId: string,
    id: string,
  ) {
    return db.$transaction(async (tx) => {
      await authority(tx, auth, organizationId, 'CLIENT');
      const invitation = await tx.invitation.findFirst({
        where: { organizationId, id },
        select: invitationSelect,
      });
      if (!invitation) throw new HttpError('NOT_FOUND');
      return invitation;
    });
  }
  return {
    async list(
      auth: PresentedSession,
      organizationId: string,
      query: InvitationsQuery,
    ) {
      return db.$transaction(
        async (tx) => {
          await assertSession(tx, auth);
          const scope = await resolveWorkspace(tx, auth.userId, organizationId);
          canManage(scope.role, 'CLIENT');
          const where = {
            organizationId,
            ...(scope.role === 'STAFF' ? { role: 'CLIENT' as const } : {}),
          };
          const total = await tx.invitation.count({ where });
          const items = await tx.invitation.findMany({
            where,
            select: invitationSelect,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            take: query.limit,
            skip: query.offset,
          });
          return { items, total, ...query };
        },
        { isolationLevel: 'RepeatableRead' },
      );
    },
    async create(
      auth: PresentedSession,
      organizationId: string,
      input: CreateInvitationInput,
    ) {
      const target: Target = {
        ...input,
        clientId: input.role === 'CLIENT' ? input.clientId : null,
      };
      return manage(
        auth,
        organizationId,
        input.role,
        input.email,
        async (tx) => {
          if (!config.email.enabled) throw new HttpError('SERVICE_UNAVAILABLE');
          const existing = await tx.invitation.findFirst({
            where: {
              organizationId,
              email: input.email,
              consumedAt: null,
              revokedAt: null,
            },
            select: { id: true },
          });
          if (existing) throw new HttpError('INVITATION_CONFLICT');
          return issue(tx, auth, organizationId, target);
        },
      );
    },
    async reissue(auth: PresentedSession, organizationId: string, id: string) {
      const original = await find(auth, organizationId, id);
      return manage(
        auth,
        organizationId,
        original.role,
        original.email,
        async (tx) => {
          if (!config.email.enabled) throw new HttpError('SERVICE_UNAVAILABLE');
          const changed = await tx.invitation.updateMany({
            where: { organizationId, id, consumedAt: null, revokedAt: null },
            data: { revokedAt: new Date() },
          });
          if (changed.count !== 1) throw new HttpError('INVITATION_CONFLICT');
          await audit(
            tx,
            organizationId,
            auth.userId,
            id,
            'invitation.revoked',
          );
          return issue(tx, auth, organizationId, {
            email: original.email,
            role: original.role as Target['role'],
            clientId: original.clientId,
          });
        },
      );
    },
    async revoke(auth: PresentedSession, organizationId: string, id: string) {
      const original = await find(auth, organizationId, id);
      return manage(
        auth,
        organizationId,
        original.role,
        original.email,
        async (tx) => {
          const changed = await tx.invitation.updateMany({
            where: { organizationId, id, consumedAt: null, revokedAt: null },
            data: { revokedAt: new Date() },
          });
          if (changed.count !== 1) throw new HttpError('INVITATION_CONFLICT');
          await audit(
            tx,
            organizationId,
            auth.userId,
            id,
            'invitation.revoked',
          );
        },
      );
    },
    async accept(input: AcceptInvitationInput, previous?: PresentedSession) {
      const tokenHash = hashSessionToken(input.token);
      const candidate = await db.invitation.findUnique({
        where: { tokenHash },
      });
      if (
        !candidate ||
        candidate.consumedAt ||
        candidate.revokedAt ||
        candidate.expiresAt <= new Date()
      )
        invalid();
      const existing = await db.user.findUnique({
        where: { email: candidate.email },
        select: { id: true },
      });
      // Existing accounts prove email ownership with the established login session.
      if (
        existing
          ? !previous || previous.userId !== existing.id || 'password' in input
          : previous || !('password' in input)
      )
        invalid();
      return work(async () => {
        const passwordHash =
          'password' in input ? await hash(input.password) : undefined;
        const grant = createSessionGrant(config.sessionTtlSeconds);
        try {
          return await db.$transaction(async (tx) => {
            await lockUsers(tx, previous ? [previous.userId] : []);
            await lockOrganization(tx, candidate.organizationId);
            if (previous) await assertSession(tx, previous);
            const current = await tx.invitation.findFirst({
              where: {
                id: candidate.id,
                tokenHash,
                consumedAt: null,
                revokedAt: null,
                expiresAt: { gt: new Date() },
              },
            });
            if (!current) invalid();
            if (current.clientId) {
              try {
                await requireActiveClient(tx, current, current.clientId);
              } catch (error) {
                if (error instanceof HttpError && error.code === 'NOT_FOUND')
                  invalid();
                throw error;
              }
            }
            let user = await tx.user.findUnique({
              where: { email: current.email },
            });
            if (existing) {
              if (
                !user ||
                user.id !== previous?.userId ||
                user.status !== 'ACTIVE'
              )
                invalid();
            } else {
              if (user || !passwordHash || !('name' in input)) invalid();
              user = await tx.user.create({
                data: {
                  email: current.email,
                  displayName: input.name,
                  passwordHash,
                },
              });
            }
            const member = await tx.membership.findUnique({
              where: {
                organizationId_userId: {
                  organizationId: current.organizationId,
                  userId: user.id,
                },
              },
            });
            if (!compatible(member, current)) invalid();
            const membership = member
              ? await tx.membership.update({
                  where: { id: member.id },
                  data: { status: 'ACTIVE' },
                  select: {
                    id: true,
                    role: true,
                    status: true,
                    clientId: true,
                  },
                })
              : await tx.membership.create({
                  data: {
                    organizationId: current.organizationId,
                    userId: user.id,
                    role: current.role,
                    clientId: current.clientId,
                  },
                  select: {
                    id: true,
                    role: true,
                    status: true,
                    clientId: true,
                  },
                });
            const now = new Date();
            const consumed = await tx.invitation.updateMany({
              where: {
                id: current.id,
                consumedAt: null,
                revokedAt: null,
                expiresAt: { gt: now },
              },
              data: { consumedAt: now },
            });
            if (consumed.count !== 1) invalid();
            await audit(
              tx,
              current.organizationId,
              user.id,
              current.id,
              'invitation.accepted',
            );
            await revokePresented(tx, previous, now);
            await tx.session.create({
              data: {
                userId: user.id,
                tokenHash: grant.tokenHash,
                expiresAt: grant.expiresAt,
              },
            });
            if (previous) {
              // Acceptance owns only this workspace's Organization lock. Keep its
              // replacement audit local; fanout would acquire other tenants' FK locks.
              await writeAuditEvents(tx, [
                {
                  organizationId: current.organizationId,
                  actorType: 'USER',
                  actorId: user.id,
                  action: 'auth.session_replaced',
                  entityType: 'USER',
                  entityId: user.id,
                  metadata: { reason: 'INVITATION' },
                },
              ]);
            }
            return {
              user: {
                id: user.id,
                email: user.email,
                displayName: user.displayName,
              },
              membership,
              organizationId: current.organizationId,
              grant,
            };
          });
        } catch (error) {
          if (error instanceof HttpError && error.code === 'UNAUTHENTICATED')
            invalid();
          // Concurrent new-account creation in another workspace is resolved by login.
          if (
            error instanceof Prisma.PrismaClientKnownRequestError &&
            error.code === 'P2002'
          )
            invalid();
          throw error;
        }
      });
    },
  };
}
export type InvitationService = ReturnType<typeof createInvitationService>;
