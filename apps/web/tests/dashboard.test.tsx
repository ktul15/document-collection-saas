import { emptyDashboard as empty } from './fixtures/dashboard';
import { useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { DashboardPanel } from '../src/features/dashboard/DashboardPanel';
import { RequestsPanel } from '../src/features/requests/RequestsPanel';
import { emptyRequestDraft } from '../src/features/requests/request-draft';
const org = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4061';
const id = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4062';
const asOf = '2026-12-30T00:00:00.000Z';
const populated = {
  ...empty,
  counts: { open: 3, overdue: 1, completed: 2, pendingReview: 4 },
  upcoming: [
    {
      id,
      title: 'Synthetic upcoming',
      dueAt: asOf,
      client: { id: org, businessName: 'Synthetic client' },
    },
  ],
  clients: {
    items: [
      {
        id: org,
        businessName: 'Synthetic client',
        archivedAt: asOf,
        overdue: 1,
        progress: { approved: 1, total: 3 },
      },
    ],
    total: 11,
    limit: 10,
    offset: 0,
  },
  recentActivity: [
    {
      id,
      entityId: id,
      requestTitle: 'Synthetic activity request',
      action: 'request.created',
      occurredAt: asOf,
    },
  ],
};
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status });
function Harness({ pending = false }: { pending?: boolean }) {
  const [draft, updateDraft] = useState(emptyRequestDraft);
  return (
    <>
      <DashboardPanel
        organizationId={org}
        timezone="UTC"
        pending={pending}
        navigate={(filters) =>
          updateDraft((c) => ({ ...c, requestedNavigation: filters }))
        }
      />
      <RequestsPanel
        organizationId={org}
        timezone="UTC"
        draft={draft}
        updateDraft={updateDraft}
      />
    </>
  );
}
function setup(
  handler: (path: string) => Response | Promise<Response>,
  pending = false,
) {
  const fetcher = vi.fn((path: string) =>
    path.includes('/dashboard?')
      ? handler(path)
      : Promise.resolve(json({ items: [], total: 0, limit: 20, offset: 0 })),
  );
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Harness pending={pending} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), fetcher };
}
it('shows loading, safe failure, retry and valid zero/empty states', async () => {
  let resolve!: (value: Response) => void;
  const { user } = setup(
    () =>
      new Promise<Response>((r) => {
        resolve = r;
      }),
  );
  expect(screen.getByText('Loading dashboard…')).toBeVisible();
  await act(async () => {
    resolve(
      json({ error: { code: 'INTERNAL_ERROR', message: 'PRIVATE' } }, 500),
    );
    await Promise.resolve();
  });
  await screen.findByText(/Dashboard could not be loaded/);
  expect(screen.queryByText('PRIVATE')).not.toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Retry dashboard' }));
  await act(async () => {
    resolve(json(empty));
    await Promise.resolve();
  });
  await screen.findByRole('button', { name: 'Open requests: 0' });
  expect(screen.getByText('No upcoming open requests.')).toBeVisible();
  expect(screen.getByText('No clients on this page.')).toBeVisible();
  expect(screen.getByText('No recent request activity.')).toBeVisible();
});
it('links authoritative cards to bounded request filters and confirms draft loss', async () => {
  const { user, fetcher } = setup(() => json(populated));
  await user.click(
    await screen.findByRole('button', { name: 'Overdue open requests: 1' }),
  );
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining('dueTo=2026-12-29T23%3A59%3A59.999Z'),
      expect.anything(),
    ),
  );
  expect(screen.getByLabelText('Request status')).toHaveValue('OPEN');
  await user.click(
    screen.getByRole('button', { name: 'Completed requests: 2' }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Request status')).toHaveValue('COMPLETED'),
  );
  expect(
    screen.getByText('1/3 approved · 1 overdue open · Archived'),
  ).toBeVisible();
  expect(
    screen.getByRole('button', {
      name: /Synthetic activity request · request.created/,
    }),
  ).toBeVisible();
  await user.click(
    screen.getByRole('button', { name: 'Synthetic client · View requests' }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Filter client ID')).toHaveValue(org),
  );
  await user.click(screen.getByRole('button', { name: 'Create request' }));
  await user.type(screen.getByLabelText('Request title'), 'Unsent');
  await user.click(screen.getByRole('button', { name: 'Open requests: 3' }));
  expect(
    screen.getByText(
      /Discard unsaved request work and view dashboard requests/,
    ),
  ).toBeVisible();
  await user.click(screen.getByRole('button', { name: 'Keep request draft' }));
  expect(screen.getByLabelText('Request title')).toHaveValue('Unsent');
  await user.click(screen.getByRole('button', { name: 'Open requests: 3' }));
  await user.click(
    screen.getByRole('button', {
      name: 'Discard draft and view dashboard requests',
    }),
  );
  await waitFor(() =>
    expect(screen.getByLabelText('Request status')).toHaveValue('OPEN'),
  );
  expect(screen.queryByLabelText('Request title')).not.toBeInTheDocument();
});
it('bounds client pagination and fences request navigation during pending writes', async () => {
  const { user, fetcher } = setup(
    (path) =>
      json(
        path.includes('offset=10')
          ? { ...populated, clients: { ...populated.clients, offset: 10 } }
          : populated,
      ),
    true,
  );
  expect(
    await screen.findByRole('button', {
      name: 'Open requests: 3',
    }),
  ).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Synthetic upcoming' }),
  ).toBeDisabled();
  expect(
    screen.getByRole('button', { name: /request.created/ }),
  ).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Previous dashboard clients' }),
  ).toBeDisabled();
  await user.click(
    screen.getByRole('button', { name: 'Next dashboard clients' }),
  );
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining('dashboard?limit=10&offset=10'),
      expect.anything(),
    ),
  );
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Next dashboard clients' }),
    ).toBeDisabled(),
  );
});
