import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { clientRequest, pageSchema } from '../../api/clients';
import { ApiError, failureMessage } from '../../api/session';
import {
  invitationSchema,
  memberSchema,
  settingsInput,
  settingsSchema,
} from '../../api/team';
import { Button } from '../../components/Button';
import { FormField } from '../../components/FormField';
import { type TeamDraft } from './team-draft';

export function TeamPanel({
  organizationId,
  draft,
  updateDraft,
  onSettingsSaved,
}: {
  organizationId: string;
  draft: TeamDraft;
  updateDraft: (update: (current: TeamDraft) => TeamDraft) => void;
  onSettingsSaved?: () => Promise<unknown>;
}) {
  const queryClient = useQueryClient();
  const [checkedAt] = useState(Date.now);
  const root = `/organizations/${organizationId}`;
  const [memberOffset, setMemberOffset] = useState(0);
  const [inviteOffset, setInviteOffset] = useState(0);
  const [status, setStatus] = useState('ACTIVE');
  const [confirm, setConfirm] = useState<{
    kind: 'members' | 'invitations';
    id: string;
    label: string;
  } | null>(null);
  const lock = useRef(false);
  const notice = useRef<HTMLDivElement>(null);
  const options = {
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  } as const;
  const settings = useQuery({
    ...options,
    queryKey: ['team-settings', organizationId],
    queryFn: async ({ signal }) => {
      const result = z
        .object({
          organization: settingsSchema,
          membership: z.object({ role: z.literal('OWNER') }),
        })
        .parse(await clientRequest(root, undefined, signal));
      if (result.organization.id !== organizationId) throw new ApiError();
      return result.organization;
    },
  });
  const members = useQuery({
    ...options,
    queryKey: ['team-members', organizationId, status, memberOffset],
    queryFn: async ({ signal }) =>
      pageSchema(memberSchema).parse(
        await clientRequest(
          `${root}/members?status=${status}&limit=20&offset=${memberOffset}`,
          undefined,
          signal,
        ),
      ),
  });
  // Invitation API has no role filter. Paginate the complete server issuance list
  // and label client invitations; client management remains in the client UI.
  const invitations = useQuery({
    ...options,
    queryKey: ['team-invitations', organizationId, inviteOffset],
    queryFn: async ({ signal }) =>
      pageSchema(invitationSchema).parse(
        await clientRequest(
          `${root}/invitations?limit=20&offset=${inviteOffset}`,
          undefined,
          signal,
        ),
      ),
  });
  const patch = (value: Partial<TeamDraft>) =>
    updateDraft((current) => ({ ...current, ...value }));
  const run = async (
    action: () => Promise<void>,
    message: string,
    operation: 'general' | 'invitation' | 'settings' = 'general',
  ) => {
    if (lock.current || draft.pending) return;
    lock.current = true;
    patch({ pending: true, failure: '', invalid: [], message: '' });
    try {
      await action();
      patch({ message });
      setConfirm(null);
      await Promise.all([
        ...['team-settings', 'team-members', 'team-invitations'].map((key) =>
          queryClient.invalidateQueries({ queryKey: [key, organizationId] }),
        ),
      ]);
      if (operation === 'settings') await onSettingsSaved?.();
    } catch (error) {
      patch({
        failure:
          error instanceof ApiError && error.code === 'LAST_OWNER_REQUIRED'
            ? 'The last owner cannot be removed. Owner removal and transfer are unavailable.'
            : error instanceof ApiError && error.status === 409
              ? 'The record changed or conflicts with existing access. Reload before trying again.'
              : operation === 'invitation' &&
                  error instanceof ApiError &&
                  error.status === 503
                ? 'Invitations require configured email delivery. Please try again later.'
                : failureMessage(error),
        invalid: error instanceof ApiError ? error.fields : [],
      });
      queueMicrotask(() => notice.current?.focus());
    } finally {
      lock.current = false;
      patch({ pending: false });
    }
  };
  const values = draft.settings ?? settings.data;
  const invalid = (field: string) =>
    draft.invalid.includes(field)
      ? 'Check this value and try again.'
      : undefined;
  return (
    <section className="client-management">
      <h2>Team and workspace settings</h2>
      <p>
        Owner access cannot be removed here, including the last owner. Ownership
        transfer is unavailable.
      </p>
      {draft.failure && (
        <div role="alert" tabIndex={-1} ref={notice}>
          {draft.failure}
        </div>
      )}
      {draft.message && <p role="status">{draft.message}</p>}
      <fieldset disabled={draft.pending}>
        <legend>Workspace settings</legend>
        {settings.isFetching ? (
          <p role="status">Loading settings…</p>
        ) : settings.isError ? (
          <>
            <p role="alert">
              Settings could not be loaded. {failureMessage(settings.error)}
            </p>
            <Button onClick={() => void settings.refetch()}>
              Retry settings
            </Button>
          </>
        ) : (
          values && (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const parsed = settingsInput.safeParse(values);
                if (!parsed.success) {
                  patch({
                    invalid: parsed.error.issues.map((issue) =>
                      String(issue.path[0]),
                    ),
                    failure: 'Enter a workspace name and valid IANA timezone.',
                  });
                  queueMicrotask(() => notice.current?.focus());
                  return;
                }
                void run(
                  async () => {
                    const result = z
                      .object({ organization: settingsSchema })
                      .parse(
                        await clientRequest(
                          root,
                          parsed.data,
                          undefined,
                          'PATCH',
                        ),
                      );
                    if (result.organization.id !== organizationId)
                      throw new ApiError();
                    patch({ settings: null });
                  },
                  'Workspace settings saved.',
                  'settings',
                );
              }}
            >
              <FormField
                label="Workspace name"
                required
                maxLength={160}
                value={values.name}
                error={invalid('name')}
                onChange={(event) =>
                  patch({ settings: { ...values, name: event.target.value } })
                }
              />
              <FormField
                label="IANA timezone"
                required
                maxLength={64}
                hint="For example, Asia/Kolkata or UTC."
                value={values.timezone}
                error={invalid('timezone')}
                onChange={(event) =>
                  patch({
                    settings: { ...values, timezone: event.target.value },
                  })
                }
              />
              <label>
                <input
                  type="checkbox"
                  checked={values.remindersEnabled}
                  onChange={(event) =>
                    patch({
                      settings: {
                        ...values,
                        remindersEnabled: event.target.checked,
                      },
                    })
                  }
                />{' '}
                Enable reminders by default
              </label>
              <p>
                This saves a preference. Reminder execution arrives in a later
                milestone.
              </p>
              <Button type="submit">Save workspace settings</Button>
            </form>
          )
        )}
      </fieldset>
      <fieldset disabled={draft.pending}>
        <legend>Invite staff</legend>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const email = z
              .email()
              .max(320)
              .safeParse(draft.email.trim().toLowerCase());
            if (!email.success) {
              patch({
                invalid: ['email'],
                failure: 'Enter a valid staff email address.',
              });
              return;
            }
            void run(
              async () => {
                const result = z.object({ invitation: invitationSchema }).parse(
                  await clientRequest(`${root}/invitations`, {
                    role: 'STAFF',
                    email: email.data,
                  }),
                );
                if (result.invitation.role !== 'STAFF') throw new ApiError();
                patch({ email: '' });
              },
              'Staff invitation queued for email delivery.',
              'invitation',
            );
          }}
        >
          <FormField
            label="Staff email"
            type="email"
            required
            maxLength={320}
            value={draft.email}
            error={invalid('email')}
            onChange={(event) => patch({ email: event.target.value })}
          />
          <Button type="submit">Invite staff</Button>
        </form>
        <h3>Team memberships</h3>
        <label>
          Membership status{' '}
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setMemberOffset(0);
              setConfirm(null);
            }}
          >
            <option value="ACTIVE">Active</option>
            <option value="REVOKED">Revoked</option>
          </select>
        </label>
        {members.isFetching ? (
          <p role="status">Loading team…</p>
        ) : members.isError ? (
          <>
            <p role="alert">
              Team could not be loaded. {failureMessage(members.error)}
            </p>
            <Button onClick={() => void members.refetch()}>Retry team</Button>
          </>
        ) : (
          members.data && (
            <>
              {!members.data.items.length && (
                <p>No memberships match this filter.</p>
              )}
              <ul>
                {members.data.items.map((member) => (
                  <li key={member.id}>
                    {member.user.displayName} ({member.user.email}) —{' '}
                    {member.role} · {member.status}
                    {member.role === 'STAFF' && member.status === 'ACTIVE' && (
                      <Button
                        onClick={() =>
                          setConfirm({
                            kind: 'members',
                            id: member.id,
                            label: member.user.email,
                          })
                        }
                      >
                        Revoke staff access for {member.user.displayName}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              <Pager
                label="Team pages"
                offset={memberOffset}
                total={members.data.total}
                max={1000000}
                change={(next) => {
                  setMemberOffset(next);
                  setConfirm(null);
                }}
              />
            </>
          )
        )}
        <h3>Invitations</h3>
        <p>
          All workspace issuances are shown. Manage client contact invitations
          in Clients.
        </p>
        {invitations.isFetching ? (
          <p role="status">Loading invitations…</p>
        ) : invitations.isError ? (
          <>
            <p role="alert">
              Invitations could not be loaded.{' '}
              {failureMessage(invitations.error)}
            </p>
            <Button onClick={() => void invitations.refetch()}>
              Retry invitations
            </Button>
          </>
        ) : (
          invitations.data && (
            <>
              {!invitations.data.items.length && <p>No invitations yet.</p>}
              <ul>
                {invitations.data.items.map((invitation) => (
                  <li key={invitation.id}>
                    {invitation.email} — {invitation.role} ·{' '}
                    {invitation.consumedAt
                      ? 'Accepted'
                      : invitation.revokedAt
                        ? 'Revoked'
                        : Date.parse(invitation.expiresAt) <= checkedAt
                          ? 'Expired'
                          : 'Pending'}
                    <span> Expires {invitation.expiresAt}</span>
                    {invitation.role === 'STAFF' &&
                      !invitation.consumedAt &&
                      !invitation.revokedAt && (
                        <Button
                          onClick={() =>
                            setConfirm({
                              kind: 'invitations',
                              id: invitation.id,
                              label: invitation.email,
                            })
                          }
                        >
                          Revoke staff invitation for {invitation.email}
                        </Button>
                      )}
                  </li>
                ))}
              </ul>
              <Pager
                label="Invitation pages"
                offset={inviteOffset}
                total={invitations.data.total}
                max={10000}
                change={(next) => {
                  setInviteOffset(next);
                  setConfirm(null);
                }}
              />
            </>
          )
        )}
        {confirm && (
          <div role="group" aria-label="Confirm revocation">
            <p>
              Revoke{' '}
              {confirm.kind === 'members' ? 'staff access' : 'staff invitation'}{' '}
              for {confirm.label}?
            </p>
            <Button
              onClick={() =>
                void run(
                  async () => {
                    await clientRequest(
                      `${root}/${confirm.kind}/${confirm.id}`,
                      {},
                      undefined,
                      'DELETE',
                    );
                  },
                  confirm.kind === 'members'
                    ? 'Staff access revoked.'
                    : 'Staff invitation revoked.',
                )
              }
            >
              Confirm staff revocation
            </Button>
            <Button onClick={() => setConfirm(null)}>Cancel revocation</Button>
          </div>
        )}
      </fieldset>
      {draft.pending && <p role="status">Saving team changes…</p>}
    </section>
  );
}
function Pager({
  label,
  offset,
  total,
  max,
  change,
}: {
  label: string;
  offset: number;
  total: number;
  max: number;
  change: (next: number) => void;
}) {
  return (
    <nav aria-label={label}>
      <Button
        disabled={!offset}
        onClick={() => change(Math.max(0, offset - 20))}
      >
        Previous
      </Button>
      <span>
        {total > offset
          ? `${offset + 1}–${Math.min(offset + 20, total)} of ${total}`
          : '0 results'}
      </span>
      <Button
        disabled={offset + 20 >= total || offset + 20 > max}
        onClick={() => change(offset + 20)}
      >
        Next
      </Button>
    </nav>
  );
}
