import { ClientRequestOverview } from '../src/features/requests/ClientRequestOverview';
import { AppRoutes } from '../src/app/Routes';
import { useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { RequestsPanel } from '../src/features/requests/RequestsPanel';
import { emptyRequestDraft } from '../src/features/requests/request-draft';
import { parseRequestNavigation } from '../src/features/requests/request-navigation';
import {
  localDueDate,
  notificationMessage,
  requestApi,
} from '../src/api/requests';
const org = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4061';
const id = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4062';
const templateId = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4063';
const date = '2026-12-30T00:00:00.000Z';
const template = {
  id: templateId,
  name: 'Monthly template',
  description: null,
  revision: 1,
  archivedAt: null,
  createdAt: date,
  updatedAt: date,
  items: [
    { id, label: 'Saved statement', instructions: 'Synthetic only', order: 0 },
  ],
};
const detail = {
  id,
  clientId: org,
  client: { id: org, businessName: 'Demo Client' },
  title: 'Saved request',
  periodLabel: 'December',
  state: 'OPEN',
  revision: 1,
  dueAt: date,
  dueDateTimezone: 'UTC',
  createdAt: date,
  progress: { approved: 0, total: 1 },
  overdue: false,
  instructions: null,
  completedAt: null,
  cancelledAt: null,
  cancellationReason: null,
  items: [
    {
      id,
      label: 'Saved statement',
      instructions: null,
      order: 0,
      status: 'MISSING',
      revision: 1,
    },
  ],
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
const page = (items: unknown[] = [], total = items.length) => ({
  items,
  total,
  offset: 0,
  limit: 20,
});
function Standalone({ overview = false }: { overview?: boolean }) {
  const [draft, updateDraft] = useState(emptyRequestDraft);
  return (
    <>
      <RequestsPanel
        organizationId={org}
        timezone="UTC"
        draft={draft}
        updateDraft={updateDraft}
      />
      {overview && (
        <ClientRequestOverview
          root={`/organizations/${org}`}
          clientId={org}
          navigation={{
            pending: draft.pending,
            view: (clientId) =>
              updateDraft((c) => ({ ...c, requestedClientId: clientId })),
          }}
        />
      )}
    </>
  );
}
function setup(
  handler?: (
    path: string,
    init?: RequestInit,
  ) => Response | Promise<Response> | undefined,
  url = '/workspace',
  overview = false,
) {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    const custom = handler?.(path, init);
    if (custom) return custom;
    if (path.endsWith('/request-summary'))
      return json({
        open: 0,
        completed: 0,
        outstandingItems: 0,
        overdue: 0,
        earliestDueAt: null,
        latestDueAt: null,
        recurringRules: { available: false },
      });
    if (path.endsWith('/csrf')) return json({ csrfToken: 'proof' });
    if (path.includes('/clients?'))
      return json(page([{ id: org, businessName: 'Demo Client' }]));
    if (path.includes('/templates?')) return json(page([template]));
    if (path.endsWith(`/templates/${templateId}`)) return json({ template });
    if (path.includes('/activity?')) return json(page());
    if (path.endsWith(`/requests/${id}`)) return json({ request: detail });
    return json(page());
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[url]}>
        <Standalone overview={overview} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), fetcher };
}
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Create request' }));
  await screen.findByRole('option', { name: 'Demo Client' });
  await user.selectOptions(screen.getByLabelText('Choose client'), org);
  await user.selectOptions(
    screen.getByLabelText('Choose template'),
    templateId,
  );
  await user.click(
    screen.getByRole('button', { name: 'Refresh template preview' }),
  );
  await screen.findByText('Saved statement');
  await user.type(screen.getByLabelText('Request title'), 'Synthetic monthly');
  await user.type(screen.getByLabelText('Period label'), 'December');
  await user.type(screen.getByLabelText('Request due date'), '2027-01-31');
}
it('validates URL navigation, duplicate filters and date ranges', () => {
  for (const query of [
    'status=bad',
    'offset=1000001',
    'status=OPEN&status=OPEN',
    'draft=private',
    'clientId=bad',
    'dueFrom=2027-02-01T00:00:00Z&dueTo=2027-01-01T00:00:00Z',
  ])
    expect(parseRequestNavigation(new URLSearchParams(query)).success).toBe(
      false,
    );
  expect(
    parseRequestNavigation(
      new URLSearchParams(`request=${id}&status=OPEN&offset=20`),
    ).success,
  ).toBe(true);
  expect(
    localDueDate({
      dueAt: '2027-01-01T07:59:59.999Z',
      dueDateTimezone: 'America/Los_Angeles',
    }),
  ).toBe('2026-12-31');
  expect(notificationMessage.QUEUED).toContain('delivery is not confirmed');
  expect(notificationMessage.NO_RECIPIENT).toContain('No eligible contact');
  expect(notificationMessage.EMAIL_UNAVAILABLE).toContain('disabled');
});
it('keeps the payload/key on uncertain retry, fences duplicate submits and shows the saved receipt', async () => {
  let count = 0;
  let finish!: (value: Response) => void;
  const { user, fetcher } = setup((_path, init) => {
    if (init?.method === 'POST') {
      count++;
      return count === 1
        ? Promise.reject(new Error('lost response'))
        : new Promise((resolve) => {
            finish = resolve;
          });
    }
  });
  await fill(user);
  await user.click(screen.getByRole('button', { name: 'Save request' }));
  await screen.findByRole('alert');
  await user.click(
    screen.getByRole('button', { name: 'Retry request creation' }),
  );
  await waitFor(() => expect(count).toBe(2));
  expect(screen.getByRole('button', { name: 'Working…' })).toBeDisabled();
  const calls = fetcher.mock.calls.filter(
    ([, init]) => init?.method === 'POST',
  );
  expect(calls[0]![1]?.body).toBe(calls[1]![1]?.body);
  expect(calls[0]![1]?.headers).toEqual(calls[1]![1]?.headers);
  expect(calls[0]![1]?.credentials).toBe('include');
  await act(async () => {
    finish(
      json({ request: { id }, notification: { status: 'NO_RECIPIENT' } }, 201),
    );
    await Promise.resolve();
  });
  await screen.findByText(notificationMessage.NO_RECIPIENT);
  await screen.findByRole('heading', { name: 'Saved request' });
});
it('uses a new key after changed content and recovers a stale preview explicitly', async () => {
  const { user, fetcher } = setup((_path, init) =>
    init?.method === 'POST'
      ? json({ error: { code: 'TEMPLATE_CONFLICT' } }, 409)
      : undefined,
  );
  await fill(user);
  await user.click(screen.getByRole('button', { name: 'Save request' }));
  await screen.findByText(
    'The template changed. Refresh the preview and review it before creating.',
  );
  expect(
    screen.getByRole('button', { name: 'Retry request creation' }),
  ).toBeDisabled();
  await user.click(
    screen.getByRole('button', { name: 'Refresh template preview' }),
  );
  await user.type(screen.getByLabelText('Request title'), ' changed');
  await user.click(screen.getByRole('button', { name: 'Save request' }));
  const calls = fetcher.mock.calls.filter(
    ([, init]) => init?.method === 'POST',
  );
  expect(
    (calls[0]![1]?.headers as Record<string, string>)['Idempotency-Key'],
  ).not.toBe(
    (calls[1]![1]?.headers as Record<string, string>)['Idempotency-Key'],
  );
});
it('preserves stale edits, requires cancellation confirmation/reason, and refreshes conflicts deliberately', async () => {
  const { user, fetcher } = setup(
    (_path, init) =>
      init?.method
        ? json({ error: { code: 'REQUEST_CONFLICT' } }, 409)
        : undefined,
    `/workspace?request=${id}`,
  );
  await screen.findByLabelText('Edit instructions');
  await user.type(
    screen.getByLabelText('Edit instructions'),
    'Private unsaved',
  );
  await user.click(
    screen.getByRole('button', { name: 'Save request changes' }),
  );
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Edit instructions')).toHaveValue(
    'Private unsaved',
  );
  expect(
    screen.getByRole('button', { name: 'Save request changes' }),
  ).toBeDisabled();
  await user.click(
    screen.getByRole('button', { name: 'Discard changes and refresh request' }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Edit instructions')).toHaveValue(''),
  );
  await user.click(screen.getByRole('button', { name: /^Cancel request$/ }));
  await user.click(
    screen.getByRole('button', { name: 'Confirm cancellation' }),
  );
  expect(screen.getByLabelText('Cancellation reason')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(fetcher.mock.calls.filter(([, init]) => init?.method)).toHaveLength(1);
  await user.type(
    screen.getByLabelText('Cancellation reason'),
    'Synthetic reason',
  );
  await user.click(
    screen.getByRole('button', { name: 'Confirm cancellation' }),
  );
  await waitFor(() =>
    expect(fetcher.mock.calls.filter(([, init]) => init?.method)).toHaveLength(
      2,
    ),
  );
});
it('resets invalid navigation without sending it to the API', async () => {
  const { user, fetcher } = setup(
    undefined,
    '/workspace?status=invalid&draft=private',
  );
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Invalid request navigation',
  );
  expect(fetcher).not.toHaveBeenCalled();
  await user.click(
    screen.getByRole('button', { name: 'Reset request filters' }),
  );
  await screen.findByText('No requests match these filters.');
});

it('keeps a creation draft on same-authority refresh and clears it on workspace, role and logout changes', async () => {
  let role = 'OWNER';
  const organization = { id: org, name: 'Demo Firm', timezone: 'UTC' };
  const otherOrganization = {
    id: templateId,
    name: 'Other Firm',
    timezone: 'UTC',
  };
  const membership = { id, role, clientId: null };
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string) => {
      if (path.endsWith('/auth/me'))
        return Promise.resolve(
          json({
            user: {
              id,
              displayName: 'Demo Owner',
              email: 'owner@example.test',
            },
            session: { expiresAt: '2099-01-01T00:00:00.000Z' },
            workspaces: [
              { organization, membership: { ...membership, role } },
              {
                organization: otherOrganization,
                membership: { ...membership, role },
              },
            ],
          }),
        );
      if (path.endsWith('/csrf'))
        return Promise.resolve(json({ csrfToken: 'proof' }));
      if (path.endsWith('/logout'))
        return Promise.resolve(new Response(null, { status: 204 }));
      if (
        path.endsWith(`/organizations/${org}`) ||
        path.endsWith(`/organizations/${templateId}`)
      )
        return Promise.resolve(
          json({
            organization: path.endsWith(org) ? organization : otherOrganization,
            membership: { ...membership, role },
          }),
        );
      return Promise.resolve(json(page()));
    }),
  );
  const client = new QueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/workspace']}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole('button', { name: 'Create request' }),
  );
  await user.type(screen.getByLabelText('Request title'), 'Private draft');
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await waitFor(() =>
    expect(screen.getByLabelText('Request title')).toHaveValue('Private draft'),
  );
  await user.selectOptions(screen.getByLabelText('Workspace'), templateId);
  await user.click(
    await screen.findByRole('button', { name: 'Create request' }),
  );
  expect(screen.getByLabelText('Request title')).toHaveValue('');
  await user.type(
    screen.getByLabelText('Request title'),
    'Other private draft',
  );
  role = 'STAFF';
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await screen.findByText('Role: STAFF');
  await user.click(screen.getByRole('button', { name: 'Create request' }));
  expect(screen.getByLabelText('Request title')).toHaveValue('');
  role = 'CLIENT';
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await screen.findByText('Role: CLIENT');
  expect(screen.queryByRole('region', { name: /^Requests$/ })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  await screen.findByText('Sign in to access your workspaces.');
  expect(
    client
      .getQueryCache()
      .getAll()
      .every((query) => query.state.data === undefined),
  ).toBe(true);
});

it.each(['unchanged preview', 'whitespace edit'] as const)(
  'retains an uncertain creation key after %s',
  async (change) => {
    const { user, fetcher } = setup((_path, init) =>
      init?.method === 'POST'
        ? Promise.reject(new Error('lost committed response'))
        : undefined,
    );
    await fill(user);
    await user.click(screen.getByRole('button', { name: 'Save request' }));
    await screen.findByRole('alert');
    if (change === 'unchanged preview') {
      await user.click(
        screen.getByRole('button', { name: 'Refresh template preview' }),
      );
      await screen.findByText(
        'Preview refreshed. Review the items before creating.',
      );
    } else {
      await user.type(screen.getByLabelText('Request title'), '  ');
      await user.type(screen.getByLabelText('Request instructions'), '  ');
    }
    await user.click(
      screen.getByRole('button', { name: 'Retry request creation' }),
    );
    await waitFor(() =>
      expect(
        fetcher.mock.calls.filter(([, init]) => init?.method),
      ).toHaveLength(2),
    );
    const calls = fetcher.mock.calls.filter(([, init]) => init?.method);
    expect(calls[0]![1]?.headers).toEqual(calls[1]![1]?.headers);
    expect(calls[0]![1]?.body).toBe(calls[1]![1]?.body);
  },
);
it('rotates the creation key when a refreshed preview has changed revision', async () => {
  let revision = 1;
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'POST')
      return Promise.reject(new Error('lost response'));
    if (path.endsWith(`/templates/${templateId}`))
      return json({ template: { ...template, revision } });
  });
  await fill(user);
  await user.click(screen.getByRole('button', { name: 'Save request' }));
  await screen.findByRole('alert');
  revision = 2;
  await user.click(
    screen.getByRole('button', { name: 'Refresh template preview' }),
  );
  await screen.findByRole('heading', { name: 'Template preview · Revision 2' });
  await user.click(screen.getByRole('button', { name: 'Save request' }));
  await waitFor(() =>
    expect(fetcher.mock.calls.filter(([, init]) => init?.method)).toHaveLength(
      2,
    ),
  );
  const calls = fetcher.mock.calls.filter(([, init]) => init?.method);
  expect(
    (calls[0]![1]?.headers as Record<string, string>)['Idempotency-Key'],
  ).not.toBe(
    (calls[1]![1]?.headers as Record<string, string>)['Idempotency-Key'],
  );
});
it('refreshes the simultaneously mounted client summary after creation, edit and cancellation', async () => {
  let created = false;
  let saved = { ...detail };
  const { user } = setup(
    (path, init) => {
      if (path.endsWith('/request-summary'))
        return json({
          open: created && saved.state === 'OPEN' ? 1 : 0,
          completed: 0,
          outstandingItems: created && saved.state === 'OPEN' ? 1 : 0,
          overdue: 0,
          earliestDueAt: created && saved.state === 'OPEN' ? saved.dueAt : null,
          latestDueAt: created && saved.state === 'OPEN' ? saved.dueAt : null,
          recurringRules: { available: false },
        });
      if (init?.method === 'POST' && path.endsWith('/requests')) {
        created = true;
        return json(
          { request: { id }, notification: { status: 'QUEUED' } },
          201,
        );
      }
      if (init?.method === 'PATCH') {
        saved = { ...saved, revision: 2, dueAt: '2027-02-15T23:59:59.999Z' };
        return json({ request: { id } });
      }
      if (init?.method === 'POST' && path.endsWith('/cancel')) {
        saved = { ...saved, state: 'CANCELLED', revision: 3 };
        return json({ request: { id } });
      }
      if (path.endsWith(`/requests/${id}`)) return json({ request: saved });
    },
    '/workspace',
    true,
  );
  await screen.findByText(
    '0 open · 0 completed · 0 outstanding items · 0 overdue',
  );
  await fill(user);
  await user.click(screen.getByRole('button', { name: 'Save request' }));
  await screen.findByText(
    '1 open · 0 completed · 1 outstanding items · 0 overdue',
  );
  await screen.findByLabelText('Edit due date');
  await user.clear(screen.getByLabelText('Edit due date'));
  await user.type(screen.getByLabelText('Edit due date'), '2027-02-15');
  await user.click(
    screen.getByRole('button', { name: 'Save request changes' }),
  );
  await screen.findByText(
    'Open due dates: 2027-02-15T23:59:59.999Z – 2027-02-15T23:59:59.999Z',
  );
  await screen.findByText('Request saved.');
  await user.click(screen.getByRole('button', { name: /^Cancel request$/ }));
  await user.type(
    screen.getByLabelText('Cancellation reason'),
    'Synthetic reason',
  );
  await user.click(
    screen.getByRole('button', { name: 'Confirm cancellation' }),
  );
  await screen.findByText(
    '0 open · 0 completed · 0 outstanding items · 0 overdue',
  );
  await screen.findByText('Open due dates: None – None');
});
it('confirms discarding a creation draft for client navigation and disables navigation during a pending attempt', async () => {
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup(
    (_path, init) =>
      init?.method === 'POST'
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : undefined,
    '/workspace',
    true,
  );
  await fill(user);
  await user.click(
    screen.getByRole('button', { name: 'View client requests' }),
  );
  await screen.findByRole('group', { name: 'Confirm request navigation' });
  await user.click(screen.getByRole('button', { name: 'Keep request draft' }));
  expect(screen.getByLabelText('Request title')).toHaveValue(
    'Synthetic monthly',
  );
  await user.click(screen.getByRole('button', { name: 'Save request' }));
  await waitFor(() =>
    expect(fetcher.mock.calls.filter(([, init]) => init?.method)).toHaveLength(
      1,
    ),
  );
  expect(
    screen.getByRole('button', { name: 'View client requests' }),
  ).toBeDisabled();
  await act(async () => {
    finish(json({ error: { code: 'INTERNAL_ERROR' } }, 500));
    await Promise.resolve();
  });
  await screen.findByRole('alert');
  await user.click(
    screen.getByRole('button', { name: 'View client requests' }),
  );
  await user.click(
    screen.getByRole('button', {
      name: 'Discard draft and view client requests',
    }),
  );
  await screen.findByText('No requests match these filters.');
  expect(screen.queryByLabelText('Request title')).toBeNull();
  expect(screen.getByLabelText('Filter client ID')).toHaveValue(org);
});

function missingResourceWorkspace(
  query: 'request' | 'clientId',
  firstExists = false,
) {
  const organizations = [
    { id: org, name: 'Demo Firm', timezone: 'UTC' },
    { id: templateId, name: 'Other Firm', timezone: 'UTC' },
  ];
  const membership = { id, role: 'OWNER', clientId: null };
  const fetcher = vi.fn((path: string) => {
    if (path.endsWith('/auth/me'))
      return Promise.resolve(
        json({
          user: { id, displayName: 'Demo Owner', email: 'owner@example.test' },
          session: { expiresAt: '2099-01-01T00:00:00.000Z' },
          workspaces: organizations.map((organization) => ({
            organization,
            membership,
          })),
        }),
      );
    const organization = organizations.find((value) =>
      path.endsWith(`/organizations/${value.id}`),
    );
    if (organization)
      return Promise.resolve(json({ organization, membership }));
    if (path.endsWith(`/requests/${id}`))
      return Promise.resolve(
        firstExists && path.includes(`/organizations/${org}/`)
          ? json({ request: detail })
          : json({ error: { code: 'NOT_FOUND' } }, 404),
      );
    if (query === 'clientId' && path.includes('/requests?'))
      return Promise.resolve(json({ error: { code: 'NOT_FOUND' } }, 404));
    return Promise.resolve(json(page()));
  });
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[`/workspace?${query}=${id}`]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), fetcher };
}
it.each(['request', 'clientId'] as const)(
  'keeps missing %s navigation recoverable without repeated identity refresh',
  async (query) => {
    const { user, fetcher } = missingResourceWorkspace(query);
    await screen.findByText(
      query === 'request'
        ? 'This request is unavailable in this workspace. Go back to choose another request.'
        : 'This client filter is unavailable in this workspace. Reset request filters to continue.',
    );
    expect(
      fetcher.mock.calls.filter(([path]) => path.endsWith('/auth/me')),
    ).toHaveLength(1);
    expect(
      fetcher.mock.calls.filter(([path]) =>
        query === 'request'
          ? path.endsWith(`/requests/${id}`)
          : path.includes('/requests?'),
      ),
    ).toHaveLength(1);
    await user.click(
      screen.getByRole('button', {
        name: query === 'request' ? 'Retry request detail' : 'Retry requests',
      }),
    );
    await waitFor(() =>
      expect(
        fetcher.mock.calls.filter(([path]) =>
          query === 'request'
            ? path.endsWith(`/requests/${id}`)
            : path.includes('/requests?'),
        ),
      ).toHaveLength(2),
    );
    expect(
      fetcher.mock.calls.filter(([path]) => path.endsWith('/auth/me')),
    ).toHaveLength(1);
  },
);
it('shows a recoverable missing-resource state after switching workspaces with a request URL', async () => {
  const { user, fetcher } = missingResourceWorkspace('request', true);
  await screen.findByRole('heading', { name: 'Saved request' });
  await user.selectOptions(screen.getByLabelText('Workspace'), templateId);
  await screen.findByText(
    'This request is unavailable in this workspace. Go back to choose another request.',
  );
  expect(
    fetcher.mock.calls.filter(([path]) => path.endsWith('/auth/me')),
  ).toHaveLength(1);
  expect(
    fetcher.mock.calls.filter(([path]) => path.endsWith(`/requests/${id}`)),
  ).toHaveLength(2);
  await user.click(screen.getByRole('button', { name: 'Back to requests' }));
  await screen.findByText('No requests match these filters.');
});

it('refreshes identity on confirmed workspace loss but not on an absent resource in an accessible workspace', async () => {
  const invalid = vi.fn();
  window.addEventListener('identity-invalid', invalid);
  let workspaceMissing = true;
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string) =>
      Promise.resolve(
        path.endsWith(`/organizations/${org}`) && !workspaceMissing
          ? json({})
          : json({ error: { code: 'NOT_FOUND' } }, 404),
      ),
    ),
  );
  try {
    await expect(
      requestApi(`/organizations/${org}/requests/${id}`),
    ).rejects.toMatchObject({ status: 404 });
    expect(invalid).toHaveBeenCalledTimes(1);
    workspaceMissing = false;
    await expect(
      requestApi(`/organizations/${org}/requests/${id}`),
    ).rejects.toMatchObject({ status: 404 });
    expect(invalid).toHaveBeenCalledTimes(1);
  } finally {
    window.removeEventListener('identity-invalid', invalid);
  }
});
