import { emptyDashboard } from './fixtures/dashboard';
import { useState } from 'react';
import { emptyClientDraft } from '../src/features/clients/client-draft';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import { type Client } from '../src/api/clients';
import { ClientsPanel } from '../src/features/clients/ClientsPanel';
import { AppRoutes } from '../src/app/Routes';

const org = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4061';
const id = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4062';
const date = '2026-12-28T00:00:00.000Z';
const client = {
  id,
  businessName: 'Synthetic Client',
  referenceCode: null,
  contactName: null,
  contactEmail: null,
  contactPhone: null,
  internalNotes: 'Staff only',
  archivedAt: null,
  createdAt: date,
  updatedAt: date,
};
const page = (items: unknown[] = [], total = items.length, offset = 0) => ({
  items,
  total,
  offset,
  limit: 20,
});
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });
const reply = (value: unknown, status = 200) =>
  Promise.resolve(json(value, status));
const body = (init?: RequestInit): unknown =>
  JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
function StandaloneClients() {
  const [draft, updateDraft] = useState(emptyClientDraft);
  return (
    <ClientsPanel
      organizationId={org}
      draft={draft}
      updateDraft={updateDraft}
    />
  );
}
function setup(
  handler: (path: string, init?: RequestInit) => Promise<Response>,
  routes = false,
) {
  const fetcher = vi.fn((path: string, init?: RequestInit) =>
    path.includes('/dashboard?')
      ? reply(emptyDashboard)
      : path.endsWith('/csrf')
        ? Promise.resolve(json({ csrfToken: 'synthetic-proof' }))
        : path.endsWith('/request-summary')
          ? reply({
              open: 0,
              completed: 0,
              outstandingItems: 0,
              overdue: 0,
              earliestDueAt: null,
              latestDueAt: null,
              recurringRules: { available: false },
            })
          : routes &&
              /\/(members|invitations|audit-events|templates|requests)\?/.test(
                path,
              )
            ? reply(page())
            : handler(path, init),
  );
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={['/workspace']}>
        {routes ? <AppRoutes /> : <StandaloneClients />}
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), fetcher };
}
it('uses bounded pages, search, archive filters and reset; hides stale results during errors', async () => {
  const { user, fetcher } = setup((path) =>
    path.includes('offset=20')
      ? reply({ error: { code: 'INTERNAL_ERROR', message: 'secret SQL' } }, 500)
      : reply(page([client], 21)),
  );
  await screen.findByRole('button', { name: client.businessName });
  await user.click(screen.getByRole('button', { name: 'Next' }));
  await screen.findByRole('alert');
  expect(
    screen.queryByRole('button', { name: client.businessName }),
  ).toBeNull();
  expect(screen.queryByText('secret SQL')).toBeNull();
  await user.type(screen.getByLabelText('Search clients'), 'A&B');
  await user.click(screen.getByRole('button', { name: 'Search' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining('search=A%26B&status=active&limit=20&offset=0'),
      expect.anything(),
    ),
  );
  await user.selectOptions(
    screen.getByLabelText('Status', { exact: true }),
    'archived',
  );
  await user.click(screen.getByRole('button', { name: 'Reset filters' }));
  expect(screen.getByLabelText('Search clients')).toHaveValue('');
  expect(screen.getByLabelText('Status', { exact: true })).toHaveValue(
    'active',
  );
});
it('normalizes optional fields and prevents duplicate creation while pending', async () => {
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup(async (_path, init) =>
    init?.method === 'POST'
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : json(page()),
  );
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  await user.type(screen.getByLabelText('Business name'), '  New client  ');
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  const mutations = fetcher.mock.calls.filter(
    ([, init]) => init?.method === 'POST',
  );
  expect(mutations).toHaveLength(1);
  expect(body(mutations[0]![1])).toMatchObject({
    businessName: 'New client',
    internalNotes: null,
  });
  await act(async () => {
    finish(json({ client }));
    await Promise.resolve();
  });
  await screen.findByRole('heading', { name: 'Clients' });
});
it('PATCHes edits with fresh CSRF and confirms archive/reactivation before sending', async () => {
  let current: Client = { ...client };
  const { user, fetcher } = setup(async (path, init) => {
    await Promise.resolve();
    if (init?.method === 'PATCH') {
      current = {
        ...current,
        ...z.record(z.string(), z.string().nullable()).parse(body(init)),
        updatedAt: '2026-12-28T01:00:00.000Z',
      };
      return json({ client: current });
    }
    if (path.endsWith('/archive')) {
      current = { ...current, archivedAt: date };
      return json({ client: current });
    }
    if (path.endsWith('/reactivate')) {
      current = { ...current, archivedAt: null };
      return json({ client: current });
    }
    return json(
      path.includes('/contacts')
        ? page()
        : path.endsWith(id)
          ? { client: current }
          : page([current]),
    );
  });
  await user.click(
    await screen.findByRole('button', { name: client.businessName }),
  );
  await user.clear(await screen.findByLabelText('Internal notes'));
  await user.click(screen.getByRole('button', { name: 'Save client' }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining(`/clients/${id}`),
      expect.objectContaining({
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': 'synthetic-proof',
        },
      }),
    ),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Archive client' }),
  );
  expect(fetcher.mock.calls.some(([path]) => path.endsWith('/archive'))).toBe(
    false,
  );
  await user.click(screen.getByRole('button', { name: 'Confirm archive' }));
  await user.click(
    await screen.findByRole('button', { name: 'Reactivate client' }),
  );
  await user.click(
    screen.getByRole('button', { name: 'Confirm reactivation' }),
  );
  await screen.findByRole('button', { name: 'Archive client' });
});
it('scopes invitations and confirms membership revocation; never renders raw errors', async () => {
  const contact = {
    id: org,
    status: 'ACTIVE',
    createdAt: date,
    user: {
      id: org,
      email: 'contact@example.test',
      displayName: 'Demo Contact',
    },
  };
  const { user, fetcher } = setup(async (path, init) => {
    await Promise.resolve();
    if (init?.method === 'DELETE') return new Response(null, { status: 204 });
    if (path.endsWith('/invitations'))
      return json(
        { error: { code: 'SERVICE_UNAVAILABLE', message: 'private token' } },
        503,
      );
    return json(
      path.includes('/contacts')
        ? page([contact])
        : path.endsWith(id)
          ? { client }
          : page([client]),
    );
  });
  await user.click(
    await screen.findByRole('button', { name: client.businessName }),
  );
  await user.click(
    await screen.findByRole('button', {
      name: 'Revoke access for Demo Contact',
    }),
  );
  expect(fetcher.mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(
    false,
  );
  await user.click(screen.getByRole('button', { name: 'Confirm revocation' }));
  await screen.findByText('Contact access revoked.');
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/organizations/${org}/members/${org}`,
    expect.objectContaining({ method: 'DELETE' }),
  );
  await user.type(
    screen.getByLabelText('Invite contact email'),
    'contact@example.test',
  );
  await user.click(screen.getByRole('button', { name: 'Invite contact' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('private token')).toBeNull();
  const call = fetcher.mock.calls.find(([path]) =>
    path.endsWith('/invitations'),
  )!;
  expect(body(call[1])).toEqual({
    role: 'CLIENT',
    clientId: id,
    email: 'contact@example.test',
  });
});
it('client role cannot mount the directory or request private DTOs', async () => {
  const { fetcher } = setup(
    (path) =>
      reply(
        path.endsWith('/me')
          ? {
              user: {
                id,
                email: 'client@example.test',
                displayName: 'Contact',
              },
              session: { expiresAt: '2099-01-01T00:00:00.000Z' },
              workspaces: [
                {
                  organization: { id: org, name: 'Firm', timezone: 'UTC' },
                  membership: { id, role: 'CLIENT' },
                },
              ],
            }
          : {
              organization: { id: org, name: 'Firm', timezone: 'UTC' },
              membership: { id, role: 'CLIENT', clientId: id },
            },
      ),
    true,
  );
  await screen.findByText('Role: CLIENT');
  expect(screen.queryByRole('heading', { name: 'Clients' })).toBeNull();
  expect(fetcher.mock.calls.some(([path]) => path.includes('/clients'))).toBe(
    false,
  );
});
it.each([401, 403, 404])(
  'refreshes identity on scoped %s without displaying stale records',
  async (status) => {
    const listener = vi.fn();
    window.addEventListener('identity-invalid', listener);
    try {
      setup(() => reply({ error: { code: 'FORBIDDEN' } }, status));
      await screen.findByRole('alert');
      expect(listener).toHaveBeenCalledOnce();
      expect(screen.queryByText('Staff only')).toBeNull();
    } finally {
      window.removeEventListener('identity-invalid', listener);
    }
  },
);
it('discards a late directory page after filters change', async () => {
  let finish!: (response: Response) => void;
  const { user } = setup((path) =>
    path.includes('status=active')
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : reply(
          page([
            { ...client, businessName: 'Archived client', archivedAt: date },
          ]),
        ),
  );
  await user.selectOptions(
    screen.getByLabelText('Status', { exact: true }),
    'archived',
  );
  await screen.findByRole('button', { name: 'Archived client' });
  await act(async () => {
    finish(json(page([client])));
    await Promise.resolve();
  });
  expect(
    screen.queryByRole('button', { name: client.businessName }),
  ).toBeNull();
  expect(screen.getByRole('button', { name: 'Archived client' })).toBeVisible();
});
it('retains metadata and marks server validation fields without echoing server text', async () => {
  const { user } = setup((_path, init) =>
    init?.method === 'POST'
      ? reply(
          {
            error: {
              code: 'VALIDATION_ERROR',
              fields: ['businessName'],
              message: 'RAW SECRET',
            },
          },
          422,
        )
      : reply(page()),
  );
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  await user.type(screen.getByLabelText('Business name'), 'Synthetic name');
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Business name')).toHaveValue('Synthetic name');
  expect(screen.getByLabelText('Business name')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.queryByText('RAW SECRET')).toBeNull();
});
const identity = {
  user: { id, email: 'owner@example.test', displayName: 'Demo Owner' },
  session: { expiresAt: '2099-01-01T00:00:00.000Z' },
  workspaces: [
    {
      organization: { id: org, name: 'Firm', timezone: 'UTC' },
      membership: { id, role: 'OWNER' },
    },
  ],
};
const workspace = {
  organization: {
    ...identity.workspaces[0]!.organization,
    remindersEnabled: true,
  },
  membership: { id, role: 'OWNER', clientId: null },
};
it.each(['focus', 'visibilitychange', 'poll'])(
  'preserves unsent client and invitation drafts through a %s recheck, then discards them after revocation',
  async (trigger) => {
    let held = false;
    let revoked = false;
    let finish!: (response: Response) => void;
    const interval = vi.spyOn(window, 'setInterval');
    try {
      const { user } = setup((path) => {
        if (path.endsWith('/me'))
          return held
            ? new Promise((resolve) => {
                finish = resolve;
              })
            : reply(revoked ? { ...identity, workspaces: [] } : identity);
        return reply(
          path.includes('/contacts')
            ? page()
            : path.endsWith(`/clients/${id}`)
              ? { client }
              : path.includes('/clients?')
                ? page([client])
                : workspace,
        );
      }, true);
      await user.click(
        await screen.findByRole('button', { name: client.businessName }),
      );
      await user.clear(await screen.findByLabelText('Business name'));
      await user.type(
        screen.getByLabelText('Business name'),
        'Unsent business edit',
      );
      await user.type(
        screen.getByLabelText('Invite contact email'),
        'draft@example.test',
      );
      held = true;
      await act(async () => {
        if (trigger === 'poll') {
          const callback = interval.mock.calls.find(
            ([, delay]) => delay === 30000,
          )![0];
          if (typeof callback === 'function') (callback as () => void)();
        } else if (trigger === 'visibilitychange')
          document.dispatchEvent(new Event(trigger));
        else window.dispatchEvent(new Event(trigger));
        await Promise.resolve();
      });
      await screen.findByText('Checking your session…');
      expect(screen.queryByLabelText('Business name')).toBeNull();
      expect(screen.queryByDisplayValue('draft@example.test')).toBeNull();
      held = false;
      await act(async () => {
        finish(json(identity));
        await Promise.resolve();
      });
      expect(await screen.findByLabelText('Business name')).toHaveValue(
        'Unsent business edit',
      );
      expect(screen.getByLabelText('Invite contact email')).toHaveValue(
        'draft@example.test',
      );
      revoked = true;
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        await Promise.resolve();
      });
      await screen.findByText(/You have no accessible workspaces/);
      revoked = false;
      await act(async () => {
        window.dispatchEvent(new Event('focus'));
        await Promise.resolve();
      });
      await screen.findByRole('heading', { name: 'Clients' });
      await user.click(
        await screen.findByRole('button', { name: client.businessName }),
      );
      expect(await screen.findByLabelText('Business name')).toHaveValue(
        client.businessName,
      );
      expect(screen.getByLabelText('Invite contact email')).toHaveValue('');
    } finally {
      interval.mockRestore();
    }
  },
);
it('keeps pending creation fenced through a session refresh and prevents editor navigation until it settles', async () => {
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'POST')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return reply(
      path.endsWith('/me')
        ? identity
        : path.includes('/clients?')
          ? page()
          : workspace,
    );
  }, true);
  await user.click(
    await screen.findByRole('button', { name: 'Create client' }),
  );
  await user.type(screen.getByLabelText('Business name'), 'Pending creation');
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
    ).toHaveLength(1),
  );
  await user.click(screen.getByRole('button', { name: 'Back to clients' }));
  expect(
    screen.getByRole('button', { name: 'Back to clients' }),
  ).toBeDisabled();
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  expect(await screen.findByLabelText('Business name')).toHaveValue(
    'Pending creation',
  );
  expect(screen.getByRole('button', { name: 'Saving…' })).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Back to clients' }),
  ).toBeDisabled();
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(1);
  await act(async () => {
    finish(json({ client }));
    await Promise.resolve();
  });
  await screen.findByRole('heading', { name: 'Clients' });
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  expect(screen.getByLabelText('Business name')).toHaveValue('');
});
it('associates local and server invitation validation with the email field', async () => {
  const { user, fetcher } = setup((path, init) =>
    reply(
      init?.method === 'POST'
        ? {
            error: {
              code: 'VALIDATION_ERROR',
              fields: ['email'],
              message: 'RAW SECRET',
            },
          }
        : path.includes('/contacts')
          ? page()
          : path.endsWith(id)
            ? { client }
            : page([client]),
      init?.method === 'POST' ? 422 : 200,
    ),
  );
  await user.click(
    await screen.findByRole('button', { name: client.businessName }),
  );
  const email = await screen.findByLabelText('Invite contact email');
  await user.type(email, 'contact@example');
  await user.click(screen.getByRole('button', { name: 'Invite contact' }));
  expect(email).toHaveAttribute('aria-invalid', 'true');
  expect(email).toHaveAccessibleDescription(
    'Enter a valid email address, including a complete domain.',
  );
  expect(
    fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
  ).toHaveLength(0);
  await user.clear(email);
  await user.type(email, 'valid@example.test');
  await user.click(screen.getByRole('button', { name: 'Invite contact' }));
  await screen.findByRole('alert');
  expect(email).toHaveValue('valid@example.test');
  expect(email).toHaveAttribute('aria-invalid', 'true');
  expect(email).toHaveAccessibleDescription(
    'Enter a valid email address, including a complete domain.',
  );
  expect(screen.queryByText('RAW SECRET')).toBeNull();
});
it('associates the internal-notes server validation error with its textarea', async () => {
  const { user } = setup((_path, init) =>
    init?.method === 'POST'
      ? reply(
          { error: { code: 'VALIDATION_ERROR', fields: ['internalNotes'] } },
          422,
        )
      : reply(page()),
  );
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  await user.type(screen.getByLabelText('Business name'), 'New client');
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Internal notes')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.getByLabelText('Internal notes')).toHaveAccessibleDescription(
    'Check this field.',
  );
});
it('fences a stale creation result after switching away from and back to its workspace', async () => {
  const other = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4063';
  const multiple = {
    ...identity,
    workspaces: [
      ...identity.workspaces,
      {
        organization: { id: other, name: 'Other Firm', timezone: 'UTC' },
        membership: { id: other, role: 'OWNER' },
      },
    ],
  };
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'POST')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return reply(
      path.endsWith('/me')
        ? multiple
        : path.includes('/clients?')
          ? page()
          : path.endsWith(other)
            ? {
                ...workspace,
                organization: multiple.workspaces[1]!.organization,
                membership: { ...workspace.membership, id: other },
              }
            : workspace,
    );
  }, true);
  await user.click(
    await screen.findByRole('button', { name: 'Create client' }),
  );
  await user.type(screen.getByLabelText('Business name'), 'First creation');
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
    ).toHaveLength(1),
  );
  await user.selectOptions(screen.getByLabelText('Workspace'), other);
  await screen.findByRole('heading', { name: 'Other Firm' });
  await user.selectOptions(screen.getByLabelText('Workspace'), org);
  await user.click(
    await screen.findByRole('button', { name: 'Create client' }),
  );
  await user.type(screen.getByLabelText('Business name'), 'Newer draft');
  await act(async () => {
    finish(json({ client }));
    await Promise.resolve();
  });
  expect(screen.getByLabelText('Business name')).toHaveValue('Newer draft');
  expect(screen.getByRole('button', { name: 'Create client' })).toBeEnabled();
});
it('shows a deferred mutation failure after its form remounts during revalidation', async () => {
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'POST')
      return new Promise((resolve) => {
        finish = resolve;
      });
    return reply(
      path.endsWith('/me')
        ? identity
        : path.includes('/clients?')
          ? page()
          : workspace,
    );
  }, true);
  await user.click(
    await screen.findByRole('button', { name: 'Create client' }),
  );
  await user.type(screen.getByLabelText('Business name'), 'Unsent client');
  await user.click(screen.getByRole('button', { name: 'Create client' }));
  await waitFor(() =>
    expect(
      fetcher.mock.calls.filter(([, init]) => init?.method === 'POST'),
    ).toHaveLength(1),
  );
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await screen.findByLabelText('Business name');
  await act(async () => {
    finish(
      json(
        { error: { code: 'VALIDATION_ERROR', fields: ['businessName'] } },
        422,
      ),
    );
    await Promise.resolve();
  });
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Business name')).toHaveValue('Unsent client');
  expect(screen.getByLabelText('Business name')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.getByRole('button', { name: 'Create client' })).toBeEnabled();
});
it.each(['account', 'role', 'workspace-error', 'identity-error'])(
  'discards unsent work after an %s authority change',
  async (change) => {
    let changed = false;
    const other = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4063';
    const { user } = setup((path) => {
      if (path.endsWith('/me')) {
        if (changed && change === 'identity-error')
          return reply({ error: { code: 'INTERNAL_ERROR' } }, 500);
        return reply(
          changed && change === 'account'
            ? { ...identity, user: { ...identity.user, id: other } }
            : changed && change === 'role'
              ? {
                  ...identity,
                  workspaces: [
                    {
                      ...identity.workspaces[0],
                      membership: { id, role: 'CLIENT' },
                    },
                  ],
                }
              : identity,
        );
      }
      if (path.includes('/clients?')) return reply(page());
      if (changed && change === 'workspace-error')
        return reply({ error: { code: 'INTERNAL_ERROR' } }, 500);
      return reply(
        changed && change === 'role'
          ? { ...workspace, membership: { id, role: 'CLIENT', clientId: id } }
          : workspace,
      );
    }, true);
    await user.click(
      await screen.findByRole('button', { name: 'Create client' }),
    );
    await user.type(
      screen.getByLabelText('Business name'),
      'Private unsent draft',
    );
    changed = true;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    if (change === 'role') await screen.findByText('Role: CLIENT');
    else if (change.endsWith('error')) await screen.findByRole('alert');
    else await screen.findByRole('heading', { name: 'Clients' });
    expect(screen.queryByDisplayValue('Private unsent draft')).toBeNull();
    changed = false;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    await user.click(
      await screen.findByRole('button', { name: 'Create client' }),
    );
    expect(screen.getByLabelText('Business name')).toHaveValue('');
  },
);
