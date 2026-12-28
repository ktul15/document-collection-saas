import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/app/Routes';
const uuid = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4061';
const success = {
  user: { id: uuid },
  organization: { id: uuid },
  membership: { id: uuid, role: 'OWNER', status: 'ACTIVE' },
};
function authFetch(
  fetcher: (...args: Parameters<typeof fetch>) => Promise<Response>,
) {
  return (...args: Parameters<typeof fetch>) => {
    if (args[0] === '/api/v1/auth/csrf')
      return Promise.resolve(
        new Response(JSON.stringify({ csrfToken: 'synthetic-proof' })),
      );
    if (args[0] === '/api/v1/auth/me')
      return Promise.resolve(
        new Response(
          JSON.stringify({
            user: {
              id: uuid,
              email: 'owner@example.test',
              displayName: 'Demo Owner',
            },
            session: { expiresAt: '2099-01-01T00:00:00.000Z' },
            workspaces: [],
          }),
        ),
      );
    return fetcher(...args);
  };
}
function setup(path = '/register') {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false, gcTime: 0 } },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), client };
}
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Your name'), ' Demo Owner ');
  await user.type(screen.getByLabelText('Work email'), 'OWNER@EXAMPLE.TEST');
  await user.type(screen.getByLabelText('Organization name'), ' Demo Firm ');
  await user.type(screen.getByLabelText('Password'), '  Synthetic password  ');
}
it('validates and focuses the first invalid field without making a request', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', authFetch(fetcher));
  const { user } = setup();
  await user.click(
    screen.getByRole('button', { name: 'Create owner account' }),
  );
  expect(await screen.findByText('Enter your name.')).toBeVisible();
  expect(screen.getByLabelText('Your name')).toHaveFocus();
  expect(fetcher).not.toHaveBeenCalled();
});
it('submits normalized data once, disables pending fields, clears credentials and shows honest success', async () => {
  let finish!: (value: Response) => void;
  const fetcher = vi.fn().mockImplementation(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal('fetch', authFetch(fetcher));
  const { user, client } = setup();
  await fill(user);
  await user.dblClick(
    screen.getByRole('button', { name: 'Create owner account' }),
  );
  expect(
    screen.getByRole('button', { name: 'Creating account…' }),
  ).toBeDisabled();
  expect(screen.getByLabelText('Password')).toBeDisabled();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/auth/register',
    expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'synthetic-proof',
      },
      body: JSON.stringify({
        name: 'Demo Owner',
        email: 'owner@example.test',
        password: '  Synthetic password  ',
        organizationName: 'Demo Firm',
      }),
    }),
  );
  expect(
    JSON.stringify(
      client
        .getMutationCache()
        .getAll()
        .map((m) => m.state.variables),
    ),
  ).not.toContain('Synthetic password');
  finish(new Response(JSON.stringify(success), { status: 201 }));
  expect(
    await screen.findByRole('heading', { name: 'Your workspace starts here.' }),
  ).toBeVisible();
  expect(screen.getByText('You are signed in.')).toBeVisible();
  await waitFor(() =>
    expect(client.getMutationCache().getAll()).toHaveLength(0),
  );
});
it.each([
  [409, 'That email is already registered.'],
  [422, 'Check the highlighted fields'],
  [429, 'Wait 15 minute(s)'],
  [503, 'Registration is busy'],
  [500, 'We could not create your account'],
])(
  'handles HTTP %s without rendering arbitrary server messages or retrying',
  async (status, message) => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'SERVER_CODE',
            message: 'PRIVATE_SERVER_TEXT',
            requestId: uuid,
            fields: ['email'],
          },
        }),
        { status, headers: { 'Retry-After': '900' } },
      ),
    );
    vi.stubGlobal('fetch', authFetch(fetcher));
    const { user } = setup();
    await fill(user);
    await user.click(
      screen.getByRole('button', { name: 'Create owner account' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveFocus();
    expect(alert).toHaveTextContent(uuid);
    expect(screen.queryByText('PRIVATE_SERVER_TEXT')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);
it('explains an ambiguous network failure without automatically retrying', async () => {
  const fetcher = vi.fn().mockRejectedValue(new Error('PRIVATE_NETWORK_ERROR'));
  vi.stubGlobal('fetch', authFetch(fetcher));
  const { user } = setup();
  await fill(user);
  await user.click(
    screen.getByRole('button', { name: 'Create owner account' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'The account may have been created',
  );
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('PRIVATE_NETWORK_ERROR')).not.toBeInTheDocument();
});
it.each([
  ['/staff', 'Your account and workspaces'],
  ['/client', 'Your account and workspaces'],
  ['/login', 'Sign in'],
  ['/missing', 'That page isn’t here.'],
])('renders truthful route %s', async (path, heading) => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', authFetch(fetcher));
  setup(path);
  expect(await screen.findByRole('heading', { name: heading })).toBeVisible();
  expect(fetcher).not.toHaveBeenCalled();
});
it('offers keyboard-accessible navigation from landing to registration', async () => {
  const { user } = setup('/');
  await user.click(
    screen.getByRole('link', { name: /Create your organization/ }),
  );
  expect(
    screen.getByRole('heading', { name: 'Create your account' }),
  ).toBeVisible();
  expect(screen.getByRole('main')).toHaveFocus();
});

it('treats a malformed success response as uncertain rather than claiming account creation', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      new Response('<html>Unexpected proxy page</html>', { status: 201 }),
    );
  vi.stubGlobal('fetch', authFetch(fetcher));
  const { user } = setup();
  await fill(user);
  await user.click(
    screen.getByRole('button', { name: 'Create owner account' }),
  );
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'We could not confirm registration',
  );
  expect(
    screen.queryByRole('heading', { name: 'Your workspace starts here.' }),
  ).not.toBeInTheDocument();
});

it('keeps account creation truthful if the browser session cannot be confirmed', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((url: string) => {
      if (url.endsWith('/csrf'))
        return Promise.resolve(
          new Response(JSON.stringify({ csrfToken: 'synthetic-proof' })),
        );
      if (url.endsWith('/register'))
        return Promise.resolve(
          new Response(JSON.stringify(success), { status: 201 }),
        );
      return Promise.resolve(new Response('{}', { status: 401 }));
    }),
  );
  const { user } = setup();
  await fill(user);
  await user.click(
    screen.getByRole('button', { name: 'Create owner account' }),
  );
  expect(
    await screen.findByText('Your session could not be confirmed.'),
  ).toBeVisible();
  expect(
    screen.getByText(
      'Your owner account and organization were created successfully.',
    ),
  ).toBeVisible();
});

it.each([
  [403, 'We could not prepare secure registration'],
  [429, 'Wait 15 minute(s)'],
  [503, 'Secure registration is temporarily unavailable'],
])(
  'does not submit registration after bootstrap HTTP %s and preserves safe error metadata',
  async (status, message) => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            code: 'BOOTSTRAP_DENIED',
            requestId: uuid,
            message: 'PRIVATE_BOOTSTRAP_TEXT',
          },
        }),
        { status, headers: { 'Retry-After': '900' } },
      ),
    );
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) =>
      args[0] === '/api/v1/auth/me'
        ? Promise.resolve(new Response('{}', { status: 401 }))
        : (fetcher(...args) as Promise<Response>),
    );
    const { user } = setup();
    await fill(user);
    await user.click(
      screen.getByRole('button', { name: 'Create owner account' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(message);
    expect(alert).toHaveTextContent('Your registration was not submitted.');
    expect(alert).toHaveTextContent(uuid);
    expect(alert).not.toHaveTextContent(
      /account may have been created|PRIVATE_BOOTSTRAP_TEXT/,
    );
    expect(alert).toHaveFocus();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/auth/csrf',
      expect.objectContaining({ credentials: 'include' }),
    );
  },
);

it.each(['network', 'malformed', 'empty-proof'])(
  'reports bootstrap %s failure without POST ambiguity or submission',
  async (kind) => {
    const fetcher =
      kind === 'network'
        ? vi.fn().mockRejectedValue(new Error('PRIVATE_BOOTSTRAP_ERROR'))
        : vi
            .fn()
            .mockResolvedValue(
              new Response(
                kind === 'malformed'
                  ? '<html>PRIVATE_PROXY_TEXT</html>'
                  : JSON.stringify({ csrfToken: '' }),
              ),
            );
    vi.stubGlobal('fetch', (...args: Parameters<typeof fetch>) =>
      args[0] === '/api/v1/auth/me'
        ? Promise.resolve(new Response('{}', { status: 401 }))
        : (fetcher(...args) as Promise<Response>),
    );
    const { user } = setup();
    await fill(user);
    await user.click(
      screen.getByRole('button', { name: 'Create owner account' }),
    );
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Your registration was not submitted.');
    expect(alert).not.toHaveTextContent(
      /account may have been created|PRIVATE_/,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(
      '/api/v1/auth/csrf',
      expect.anything(),
    );
  },
);
