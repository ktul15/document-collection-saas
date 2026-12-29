import { MemoryRouter } from 'react-router-dom';
import { AppRoutes } from '../src/app/Routes';
import { useState } from 'react';
import { emptyAuditNavigation } from '../src/features/workspace/audit-navigation';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { AuditPanel } from '../src/features/workspace/AuditPanel';
const id = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4061';
const row = {
  id,
  occurredAt: '2026-01-01T00:00:00.000Z',
  actorType: 'SYSTEM',
  actorId: null,
  action: 'client.created',
  entityType: 'CLIENT',
  entityId: id,
  metadata: {},
};
function StandaloneAudit() {
  const [navigation, updateNavigation] = useState(emptyAuditNavigation);
  return (
    <AuditPanel
      organizationId={id}
      navigation={navigation}
      updateNavigation={updateNavigation}
    />
  );
}
function setup(
  handler: (path: string) => Response | Promise<Response>,
  routes = false,
) {
  const fetcher = vi.fn(handler);
  vi.stubGlobal('fetch', fetcher);
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { queries: { retry: false } } })
      }
    >
      <MemoryRouter initialEntries={['/workspace']}>
        {routes ? <AppRoutes /> : <StandaloneAudit />}
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), fetcher };
}
const page = (items: unknown[] = [], total = items.length) =>
  new Response(JSON.stringify({ items, total, limit: 20, offset: 0 }));
it('shows loading, timestamps, system actor, bounded pages, filters, reset and empty state', async () => {
  let finish!: (r: Response) => void;
  const { user, fetcher } = setup((path) =>
    path.includes('offset=0') && !path.includes('action=')
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : page(),
  );
  expect(screen.getByText('Loading audit history…')).toBeVisible();
  finish(page([row], 21));
  expect(await screen.findByText('Actor: System')).toBeVisible();
  expect(screen.getByText(row.occurredAt)).toHaveAttribute(
    'dateTime',
    row.occurredAt,
  );
  await user.click(
    within(screen.getByRole('navigation', { name: 'Audit pages' })).getByRole(
      'button',
      { name: 'Next' },
    ),
  );
  await screen.findByText('No audit events match these filters.');
  await user.selectOptions(
    screen.getByLabelText('Audit action'),
    'client.created',
  );
  await user.selectOptions(screen.getByLabelText('Audit entity'), 'CLIENT');
  await user.type(screen.getByLabelText('From date (UTC)'), '2026-01-01');
  await user.type(screen.getByLabelText('To date (UTC)'), '2026-01-02');
  await user.click(screen.getByRole('button', { name: 'Apply audit filters' }));
  await waitFor(() =>
    expect(fetcher.mock.calls.at(-1)?.[0]).toContain(
      'offset=0&action=client.created&entityType=CLIENT&from=2026-01-01T00%3A00%3A00.000Z&to=2026-01-02T23%3A59%3A59.999Z',
    ),
  );
  await user.click(screen.getByRole('button', { name: 'Reset audit filters' }));
  expect(screen.getByLabelText('Audit action')).toHaveValue('');
  expect(screen.getByLabelText('From date (UTC)')).toHaveValue('');
});
it('uses safe errors, retries and rejects reversed dates', async () => {
  let failed = true;
  const { user, fetcher } = setup(() =>
    failed
      ? new Response(
          JSON.stringify({
            error: { code: 'INTERNAL_ERROR', message: 'PRIVATE' },
          }),
          { status: 500 },
        )
      : page(),
  );
  await screen.findByRole('alert');
  expect(screen.queryByText('PRIVATE')).toBeNull();
  failed = false;
  await user.click(screen.getByRole('button', { name: 'Retry audit history' }));
  await screen.findByText('No audit events match these filters.');
  await user.type(screen.getByLabelText('From date (UTC)'), '2026-01-02');
  await user.type(screen.getByLabelText('To date (UTC)'), '2026-01-01');
  const calls = fetcher.mock.calls.length;
  await user.click(screen.getByRole('button', { name: 'Apply audit filters' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'From date must be on or before to date.',
  );
  expect(fetcher.mock.calls.length).toBe(calls);
});
it.each([401, 403, 404])(
  'refreshes identity after history denial %s',
  async (status) => {
    const listener = vi.fn();
    window.addEventListener('identity-invalid', listener);
    try {
      setup(
        () =>
          new Response(JSON.stringify({ error: { code: 'FORBIDDEN' } }), {
            status,
          }),
      );
      await screen.findByRole('alert');
      expect(listener).toHaveBeenCalled();
    } finally {
      window.removeEventListener('identity-invalid', listener);
    }
  },
);

it.each(['focus', 'visibilitychange'])(
  'preserves scoped navigation across %s rechecks while hiding private data, then clears it on workspace changes',
  async (eventName) => {
    const second = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4062';
    const organization = (orgId: string) => ({
      id: orgId,
      name: orgId === id ? 'Synthetic Firm' : 'Other Firm',
      timezone: 'UTC',
      remindersEnabled: true,
    });
    const identity = {
      user: { id, email: 'owner@example.test', displayName: 'Synthetic Owner' },
      session: { expiresAt: '2099-01-01T00:00:00.000Z' },
      workspaces: [id, second].map((orgId) => ({
        organization: organization(orgId),
        membership: { id: orgId, role: 'OWNER' },
      })),
    };
    const json = (data: unknown) => new Response(JSON.stringify(data));
    let hold = false;
    let finish!: (response: Response) => void;
    const { user, fetcher } = setup((path) => {
      if (path.endsWith('/me'))
        return hold
          ? new Promise((resolve) => {
              finish = resolve;
            })
          : json(identity);
      if (path.includes('/audit-events?')) return page([row], 41);
      if (path.includes('?')) return page();
      const orgId = path.endsWith(second) ? second : id;
      return json({
        organization: organization(orgId),
        membership: { id: orgId, role: 'OWNER', clientId: null },
      });
    }, true);
    await screen.findByText('Actor: System');
    await user.selectOptions(
      screen.getByLabelText('Audit action'),
      'client.created',
    );
    await user.click(
      screen.getByRole('button', { name: 'Apply audit filters' }),
    );
    await user.click(
      within(screen.getByRole('navigation', { name: 'Audit pages' })).getByRole(
        'button',
        { name: 'Next' },
      ),
    );
    await screen.findByText('21–40 of 41');
    // Unapplied input must survive too, without changing the active query.
    await user.selectOptions(screen.getByLabelText('Audit entity'), 'CLIENT');
    hold = true;
    await act(async () => {
      (eventName === 'focus' ? window : document).dispatchEvent(
        new Event(eventName),
      );
      await Promise.resolve();
    });
    expect(screen.queryByRole('heading', { name: 'Audit history' })).toBeNull();
    await act(async () => {
      hold = false;
      finish(json(identity));
      await Promise.resolve();
    });
    await screen.findByText('21–40 of 41');
    expect(screen.getByLabelText('Audit action')).toHaveValue('client.created');
    expect(screen.getByLabelText('Audit entity')).toHaveValue('CLIENT');
    expect(
      fetcher.mock.calls
        .filter(([path]) => path.includes('/audit-events?'))
        .at(-1)?.[0],
    ).toContain('offset=20&action=client.created');
    await user.selectOptions(
      screen.getByLabelText('Workspace', { exact: true }),
      second,
    );
    await screen.findByText('1–20 of 41');
    expect(screen.getByLabelText('Audit action')).toHaveValue('');
    expect(screen.getByLabelText('Audit entity')).toHaveValue('');
  },
);

it.each(['request.created', 'request.updated', 'request.cancelled'])(
  'offers %s/entity filters and submits both to the scoped API',
  async (action) => {
    const { user, fetcher } = setup(() => page());
    await screen.findByText('No audit events match these filters.');
    await user.selectOptions(screen.getByLabelText('Audit action'), action);
    await user.selectOptions(screen.getByLabelText('Audit entity'), 'REQUEST');
    await user.click(
      screen.getByRole('button', { name: 'Apply audit filters' }),
    );
    await waitFor(() =>
      expect(fetcher.mock.calls.at(-1)?.[0]).toContain(
        `/organizations/${id}/audit-events?limit=20&offset=0&action=${action}&entityType=REQUEST`,
      ),
    );
  },
);
