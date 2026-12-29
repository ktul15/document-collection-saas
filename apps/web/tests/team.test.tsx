import { useState } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { TeamPanel } from '../src/features/workspace/TeamPanel';
import { emptyTeamDraft } from '../src/features/workspace/team-draft';
import { AppRoutes } from '../src/app/Routes';
const org = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4061';
const id = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4062';
const date = '2026-12-28T00:00:00.000Z';
const organization = {
  id: org,
  name: 'Synthetic Firm',
  timezone: 'UTC',
  remindersEnabled: true,
};
const member = {
  id,
  role: 'STAFF',
  status: 'ACTIVE',
  clientId: null,
  createdAt: date,
  user: { id, displayName: 'Synthetic Staff', email: 'staff@example.test' },
};
const invitation = {
  id,
  email: 'invite@example.test',
  role: 'STAFF',
  clientId: null,
  createdAt: date,
  expiresAt: '2099-01-01T00:00:00.000Z',
  consumedAt: null,
  revokedAt: null,
};
const page = (items: unknown[] = [], total = items.length) => ({
  items,
  total,
  limit: 20,
  offset: 0,
});
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
function Standalone() {
  const [draft, updateDraft] = useState(emptyTeamDraft);
  return (
    <TeamPanel organizationId={org} draft={draft} updateDraft={updateDraft} />
  );
}
function setup(
  handler?: (path: string, init?: RequestInit) => Response | Promise<Response>,
  routes = false,
) {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.endsWith('/csrf')) return json({ csrfToken: 'synthetic-proof' });
    if (path.includes('/templates?')) return json(page());
    if (handler) return await handler(path, init);
    return json(
      path.includes('/members?')
        ? page([member])
        : path.includes('/invitations?')
          ? page([invitation])
          : { organization, membership: { role: 'OWNER' } },
    );
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={['/workspace']}>
        {routes ? <AppRoutes /> : <Standalone />}
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), fetcher };
}
it('validates settings then saves normalized input through CSRF and reloads persisted values', async () => {
  let current = { ...organization };
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'PATCH')
      current = {
        ...current,
        ...(JSON.parse(
          typeof init.body === 'string' ? init.body : '{}',
        ) as typeof current),
      };
    return json(
      path.includes('/members?') || path.includes('/invitations?')
        ? page()
        : { organization: current, membership: { role: 'OWNER' } },
    );
  });
  const timezone = await screen.findByLabelText('IANA timezone');
  await user.clear(timezone);
  await user.type(timezone, 'Not/AZone');
  await user.click(
    screen.getByRole('button', { name: 'Save workspace settings' }),
  );
  expect(timezone).toHaveAttribute('aria-invalid', 'true');
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(
    false,
  );
  await user.clear(timezone);
  await user.type(timezone, 'Asia/Kolkata');
  await user.click(screen.getByLabelText('Enable reminders by default'));
  await user.click(
    screen.getByRole('button', { name: 'Save workspace settings' }),
  );
  await screen.findByText('Workspace settings saved.');
  expect(current.timezone).toBe('Asia/Kolkata');
  expect(current.remindersEnabled).toBe(false);
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/organizations/${org}`,
    expect.objectContaining({
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'synthetic-proof',
      },
    }),
  );
});
it('confirms staff and invitation revocation and labels protected owners', async () => {
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    return json(
      path.includes('/members?')
        ? page([
            member,
            {
              ...member,
              id: org,
              role: 'OWNER',
              user: { ...member.user, displayName: 'Owner' },
            },
          ])
        : path.includes('/invitations?')
          ? page([invitation])
          : { organization, membership: { role: 'OWNER' } },
    );
  });
  await user.click(
    await screen.findByRole('button', {
      name: 'Revoke staff access for Synthetic Staff',
    }),
  );
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(
    false,
  );
  await user.click(screen.getByRole('button', { name: 'Cancel revocation' }));
  await user.click(
    screen.getByRole('button', {
      name: 'Revoke staff access for Synthetic Staff',
    }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Confirm staff revocation' }),
  );
  await screen.findByText('Staff access revoked.');
  expect(screen.queryByRole('button', { name: /access for Owner/ })).toBeNull();
  await user.click(
    await screen.findByRole('button', {
      name: `Revoke staff invitation for ${invitation.email}`,
    }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Confirm staff revocation' }),
  );
  await screen.findByText('Staff invitation revoked.');
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/organizations/${org}/invitations/${id}`,
    expect.objectContaining({ method: 'DELETE' }),
  );
});
it('normalizes staff email, prevents duplicate submits and reports safe queued feedback', async () => {
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'POST')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return json(
      path.includes('?')
        ? page()
        : { organization, membership: { role: 'OWNER' } },
    );
  });
  await user.type(screen.getByLabelText('Staff email'), 'STAFF@example.test');
  await user.click(screen.getByRole('button', { name: 'Invite staff' }));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Invite staff' })).toBeDisabled(),
  );
  await user.click(screen.getByRole('button', { name: 'Invite staff' }));
  const mutations = fetcher.mock.calls.filter(
    ([, init]) => init?.method === 'POST',
  );
  expect(mutations).toHaveLength(1);
  expect(JSON.parse(mutations[0]![1]!.body as string)).toEqual({
    email: 'staff@example.test',
    role: 'STAFF',
  });
  await act(async () => {
    finish(json({ invitation }));
    await Promise.resolve();
  });
  await screen.findByText('Staff invitation queued for email delivery.');
});
it('paginates server results, hides stale data on failure and retries with safe errors', async () => {
  const { user, fetcher } = setup((path) =>
    json(
      path.includes('offset=20')
        ? { error: { code: 'INTERNAL_ERROR', message: 'PRIVATE TOKEN' } }
        : path.includes('/members?')
          ? page([member], 21)
          : path.includes('/invitations?')
            ? page()
            : { organization, membership: { role: 'OWNER' } },
      path.includes('offset=20') ? 500 : 200,
    ),
  );
  await screen.findByRole('button', {
    name: 'Revoke staff access for Synthetic Staff',
  });
  await user.click(
    within(screen.getByRole('navigation', { name: 'Team pages' })).getByRole(
      'button',
      { name: 'Next' },
    ),
  );
  await screen.findByText(/Team could not be loaded/);
  expect(screen.queryByText(/Synthetic Staff/)).toBeNull();
  expect(screen.queryByText('PRIVATE TOKEN')).toBeNull();
  expect(
    fetcher.mock.calls.some(([path]) => path.endsWith('limit=20&offset=20')),
  ).toBe(true);
});
it.each([401, 403, 404])(
  'refreshes identity after scoped %s',
  async (status) => {
    const listener = vi.fn();
    window.addEventListener('identity-invalid', listener);
    try {
      setup(() => json({ error: { code: 'FORBIDDEN' } }, status));
      await screen.findByText(/Settings could not be loaded/);
      expect(listener).toHaveBeenCalled();
    } finally {
      window.removeEventListener('identity-invalid', listener);
    }
  },
);
it.each(['STAFF', 'CLIENT'])(
  'never mounts owner controls for %s',
  async (role) => {
    const { fetcher } = setup(
      (path) =>
        json(
          path.endsWith('/me')
            ? {
                user: member.user,
                session: { expiresAt: '2099-01-01T00:00:00.000Z' },
                workspaces: [{ organization, membership: { id, role } }],
              }
            : path.includes('/clients?')
              ? page()
              : {
                  organization,
                  membership: {
                    id,
                    role,
                    clientId: role === 'CLIENT' ? id : null,
                  },
                },
        ),
      true,
    );
    await screen.findByText(`Role: ${role}`);
    expect(
      screen.queryByRole('heading', { name: 'Team and workspace settings' }),
    ).toBeNull();
    expect(
      fetcher.mock.calls.some(([path]) =>
        /members|invitations|audit-events/.test(path),
      ),
    ).toBe(false);
  },
);
it('preserves scoped drafts and pending submission through identity refresh and discards owner state on downgrade', async () => {
  let role = 'OWNER';
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'POST')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return json(
      path.endsWith('/me')
        ? {
            user: member.user,
            session: { expiresAt: '2099-01-01T00:00:00.000Z' },
            workspaces: [{ organization, membership: { id, role } }],
          }
        : path.includes('?')
          ? page()
          : { organization, membership: { id, role, clientId: null } },
    );
  }, true);
  await user.type(
    await screen.findByLabelText('Staff email'),
    'unsent@example.test',
  );
  await user.click(screen.getByRole('button', { name: 'Invite staff' }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
    ).toHaveLength(1),
  );
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  expect(await screen.findByLabelText('Staff email')).toHaveValue(
    'unsent@example.test',
  );
  expect(screen.getByRole('button', { name: 'Invite staff' })).toBeDisabled();
  role = 'STAFF';
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await screen.findByText('Role: STAFF');
  await act(async () => {
    finish(json({ invitation }));
    await Promise.resolve();
  });
  role = 'OWNER';
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  expect(await screen.findByLabelText('Staff email')).toHaveValue('');
  expect(
    screen.queryByText('Staff invitation queued for email delivery.'),
  ).toBeNull();
});
it.each([
  [409, 'LAST_OWNER_REQUIRED', 'The last owner cannot be removed.'],
  [
    409,
    'INVITATION_CONFLICT',
    'The record changed or conflicts with existing access.',
  ],
  [
    503,
    'SERVICE_UNAVAILABLE',
    'Invitations require configured email delivery.',
  ],
  [422, 'VALIDATION_ERROR', 'Check the highlighted fields and try again.'],
] as const)(
  'renders safe mutation failure %s/%s and keeps entered email',
  async (status, code, message) => {
    const { user } = setup((path, init) =>
      json(
        init?.method === 'POST'
          ? { error: { code, fields: ['email'], message: 'PRIVATE TOKEN' } }
          : path.includes('?')
            ? page()
            : { organization, membership: { role: 'OWNER' } },
        init?.method === 'POST' ? status : 200,
      ),
    );
    await user.type(screen.getByLabelText('Staff email'), 'draft@example.test');
    await user.click(screen.getByRole('button', { name: 'Invite staff' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByLabelText('Staff email')).toHaveValue(
      'draft@example.test',
    );
    expect(screen.queryByText('PRIVATE TOKEN')).toBeNull();
  },
);
it('refreshes workspace heading, timezone and selector after saving settings without a reload', async () => {
  let current = { ...organization };
  const { user } = setup((path, init) => {
    if (init?.method === 'PATCH') {
      current = { ...current, name: 'Updated Firm', timezone: 'Asia/Kolkata' };
      return json({ organization: current });
    }
    return json(
      path.endsWith('/me')
        ? {
            user: member.user,
            session: { expiresAt: '2099-01-01T00:00:00.000Z' },
            workspaces: [
              { organization: current, membership: { id, role: 'OWNER' } },
            ],
          }
        : path.includes('?')
          ? page()
          : {
              organization: current,
              membership: { id, role: 'OWNER', clientId: null },
            },
    );
  }, true);
  const name = await screen.findByLabelText('Workspace name');
  await user.clear(name);
  await user.type(name, 'Updated Firm');
  const timezone = screen.getByLabelText('IANA timezone');
  await user.clear(timezone);
  await user.type(timezone, 'Asia/Kolkata');
  await user.click(
    screen.getByRole('button', { name: 'Save workspace settings' }),
  );
  expect(
    await screen.findByRole('heading', { name: 'Updated Firm' }),
  ).toBeVisible();
  expect(
    screen.getByText('Timezone: Asia/Kolkata', { exact: true }),
  ).toBeVisible();
  expect(
    within(screen.getByLabelText('Workspace', { exact: true })).getByRole(
      'option',
      { selected: true },
    ),
  ).toHaveTextContent('Updated Firm');
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Save workspace settings' }),
    ).toBeEnabled(),
  );
});
it.each(['settings', 'revocation'])(
  'uses general unavailable guidance for a %s outage',
  async (operation) => {
    const { user } = setup((path, init) => {
      if (init?.method === 'PATCH' || init?.method === 'DELETE')
        return json(
          { error: { code: 'SERVICE_UNAVAILABLE', message: 'PRIVATE TOKEN' } },
          503,
        );
      return json(
        path.includes('/members?')
          ? page([member])
          : path.includes('?')
            ? page()
            : { organization, membership: { role: 'OWNER' } },
      );
    });
    if (operation === 'settings') {
      await screen.findByLabelText('Workspace name');
      await user.click(
        screen.getByRole('button', { name: 'Save workspace settings' }),
      );
    } else {
      await user.click(
        await screen.findByRole('button', {
          name: 'Revoke staff access for Synthetic Staff',
        }),
      );
      await user.click(
        screen.getByRole('button', { name: 'Confirm staff revocation' }),
      );
    }
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This service is temporarily unavailable. Please try again later.',
    );
    expect(
      screen.queryByText(/Invitations require configured email delivery/),
    ).toBeNull();
    expect(screen.queryByText('PRIVATE TOKEN')).toBeNull();
  },
);
