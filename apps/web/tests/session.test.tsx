import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/app/Routes';
import {
  captureLinkToken,
  captureRouteToken,
  forgetLinkToken,
} from '../src/features/auth/link-token';
import { request } from '../src/api/session';

const first = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4061';
const second = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4062';
const token = 'A'.repeat(43);
const org = (id = first) => ({
  id,
  name: id === first ? 'Synthetic Firm' : 'Other Firm',
  timezone: 'UTC',
});
const identity = {
  user: { id: first, email: 'owner@example.test', displayName: 'Demo Owner' },
  session: { expiresAt: '2099-01-01T00:00:00.000Z' },
  workspaces: [first, second].map((id) => ({
    organization: org(id),
    membership: { id, role: 'OWNER' },
  })),
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
function setup(
  path = '/workspace',
  handler: (path: string, init?: RequestInit) => Promise<Response> = () =>
    Promise.resolve(json(identity)),
) {
  forgetLinkToken();
  if (path.includes('#')) {
    window.history.replaceState(null, '', path);
    captureLinkToken();
    path = path.split('#')[0]!;
  }
  const fetcher = vi.fn((url: string, init?: RequestInit) => {
    if (url.includes('/clients?') || url.includes('/templates?'))
      return Promise.resolve(
        json({ items: [], total: 0, limit: 20, offset: 0 }),
      );
    if (url.endsWith('/csrf'))
      return Promise.resolve(json({ csrfToken: 'synthetic-proof' }));
    return handler(url, init);
  });
  vi.stubGlobal('fetch', fetcher);
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false, gcTime: 0 },
    },
  });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <AppRoutes />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { user: userEvent.setup(), fetcher, client };
}
const scoped = (path: string) =>
  json({
    organization: org(path.endsWith(second) ? second : first),
    membership: { id: first, role: 'OWNER', clientId: null },
  });
it('bootstraps identity and validates each workspace selection with credentials', async () => {
  const { user, fetcher } = setup('/workspace', (path) =>
    Promise.resolve(path.endsWith('/me') ? json(identity) : scoped(path)),
  );
  expect(
    await screen.findByRole('heading', { name: 'Synthetic Firm' }),
  ).toBeVisible();
  await user.selectOptions(screen.getByLabelText('Workspace'), second);
  expect(
    await screen.findByRole('heading', { name: 'Other Firm' }),
  ).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(
    `/api/v1/organizations/${second}`,
    expect.objectContaining({ credentials: 'include' }),
  );
});
it('discards a late workspace response after a rapid switch', async () => {
  let finish!: (response: Response) => void;
  const { user } = setup('/workspace', (path) =>
    path.endsWith('/me')
      ? Promise.resolve(json(identity))
      : path.endsWith(first)
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(scoped(path)),
  );
  await user.selectOptions(await screen.findByLabelText('Workspace'), second);
  expect(
    await screen.findByRole('heading', { name: 'Other Firm' }),
  ).toBeVisible();
  await act(async () => {
    finish(scoped(first));
    await Promise.resolve();
  });
  expect(
    screen.queryByRole('heading', { name: 'Synthetic Firm' }),
  ).not.toBeInTheDocument();
});
it.each([401, 403, 404])(
  'refreshes identity after scoped HTTP %s and removes stale access',
  async (status) => {
    let removed = false;
    setup('/workspace', (path) => {
      if (path.endsWith('/me'))
        return Promise.resolve(
          json(removed ? { ...identity, workspaces: [] } : identity),
        );
      removed = true;
      return Promise.resolve(json({ error: { code: 'FORBIDDEN' } }, status));
    });
    expect(
      await screen.findByText(/You have no accessible workspaces/),
    ).toBeVisible();
    expect(screen.queryByLabelText('Workspace')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Synthetic Firm' }),
    ).not.toBeInTheDocument();
  },
);
it('hides private identity and clears the query cache on logout, even with an uncertain result', async () => {
  const { user, client } = setup('/workspace', (path) =>
    Promise.resolve(
      path.endsWith('/me')
        ? json(identity)
        : path.endsWith('/logout')
          ? json({ error: { code: 'INTERNAL_ERROR', message: token } }, 500)
          : scoped(path),
    ),
  );
  await screen.findByRole('heading', { name: 'Synthetic Firm' });
  client.setQueryData(['synthetic-private'], { secret: 'private fixture' });
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Sign-out could not be confirmed',
  );
  expect(screen.queryByText(/owner@example.test/)).not.toBeInTheDocument();
  expect(client.getQueryData(['synthetic-private'])).toBeUndefined();
  expect(screen.queryByText(token)).not.toBeInTheDocument();
});
it('shows anonymous and session-outage states without a workspace request', async () => {
  const { fetcher } = setup('/client', () => Promise.resolve(json({}, 401)));
  expect(
    await screen.findByText('Sign in to access your workspaces.'),
  ).toBeVisible();
  expect(
    fetcher.mock.calls.some(([path]) => path.includes('/organizations/')),
  ).toBe(false);
});
it('shows a recoverable session error on an invalid identity response', async () => {
  setup('/workspace', () => Promise.resolve(json({ user: identity.user })));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Your session could not be checked',
  );
  expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
});
it('validates login, suppresses duplicate submissions and opens the server-validated workspace', async () => {
  let signedIn = false;
  let finish!: (response: Response) => void;
  const { user, fetcher, client } = setup('/login', (path) => {
    if (path.endsWith('/me'))
      return Promise.resolve(signedIn ? json(identity) : json({}, 401));
    if (path.endsWith('/login'))
      return new Promise((resolve) => {
        finish = resolve;
      });
    return Promise.resolve(scoped(path));
  });
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.getByLabelText('Email')).toHaveFocus();
  await user.type(screen.getByLabelText('Email'), 'OWNER@EXAMPLE.TEST');
  await user.type(screen.getByLabelText('Password'), '  exact password  ');
  await user.dblClick(screen.getByRole('button', { name: 'Sign in' }));
  expect(screen.getByLabelText('Password')).toBeDisabled();
  expect(
    fetcher.mock.calls.filter(([path]) => path.endsWith('/login')),
  ).toHaveLength(1);
  signedIn = true;
  await act(async () => {
    finish(json(identity));
    await Promise.resolve();
  });
  expect(
    await screen.findByRole('heading', { name: 'Synthetic Firm' }),
  ).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/auth/login',
    expect.objectContaining({
      body: JSON.stringify({
        email: 'owner@example.test',
        password: '  exact password  ',
      }),
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'synthetic-proof',
      },
    }),
  );
  expect(JSON.stringify(client.getMutationCache().getAll())).not.toContain(
    'exact password',
  );
});
it.each([
  ['INVALID_CREDENTIALS', 401, 'Email or password is incorrect'],
  ['RATE_LIMITED', 429, 'Too many attempts'],
])(
  'shows safe %s login errors and clears the password',
  async (code, status, message) => {
    const { user } = setup('/login', (path) =>
      Promise.resolve(
        path.endsWith('/me')
          ? json({}, 401)
          : json({ error: { code, message: token } }, status),
      ),
    );
    await user.type(screen.getByLabelText('Email'), 'owner@example.test');
    await user.type(screen.getByLabelText('Password'), 'secret');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.getByRole('alert')).toHaveFocus();
    expect(screen.getByLabelText('Password')).toHaveValue('');
    expect(screen.queryByText(token)).not.toBeInTheDocument();
  },
);
it.each([202, 503])(
  'handles configured/unavailable recovery HTTP %s honestly',
  async (status) => {
    const { user } = setup('/password-reset', (path) =>
      Promise.resolve(
        path.endsWith('/me')
          ? json({}, 401)
          : json(
              status === 202
                ? {
                    message:
                      'If the account is eligible, a password reset email will be sent.',
                  }
                : { error: { code: 'SERVICE_UNAVAILABLE' } },
              status,
            ),
      ),
    );
    await user.type(screen.getByLabelText('Email'), 'owner@example.test');
    await user.click(screen.getByRole('button', { name: 'Send reset email' }));
    if (status === 202)
      expect(
        await screen.findByText(
          'If the account is eligible, a password reset email will be sent.',
        ),
      ).toBeVisible();
    else
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'requires configured email delivery',
      );
  },
);
it('scrubs reset history, submits the memory token, and clears private session after reset', async () => {
  const { user, fetcher } = setup(
    `/password-reset/confirm#token=${token}`,
    (path) =>
      Promise.resolve(
        path.endsWith('/me')
          ? json(identity)
          : new Response(null, { status: 204 }),
      ),
  );
  expect(window.location.hash).toBe('');
  await user.type(
    screen.getByLabelText('New password'),
    '  new synthetic password  ',
  );
  await user.click(screen.getByRole('button', { name: 'Reset password' }));
  expect(
    await screen.findByText(
      'Your password was reset. Sign in with your new password.',
    ),
  ).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/auth/password-reset/confirm',
    expect.objectContaining({
      body: JSON.stringify({ token, password: '  new synthetic password  ' }),
    }),
  );
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
});
it('accepts an invitation for an authenticated account with only the token', async () => {
  const { user, fetcher } = setup(
    `/invitations/accept#token=${token}`,
    (path) =>
      Promise.resolve(
        path.endsWith('/me')
          ? json(identity)
          : json({
              user: { id: first },
              organizationId: first,
              membership: { id: first, role: 'CLIENT', status: 'ACTIVE' },
            }),
      ),
  );
  await user.click(
    await screen.findByRole('button', { name: 'Accept invitation' }),
  );
  expect(
    await screen.findByText('Your invitation was accepted.'),
  ).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/invitations/accept',
    expect.objectContaining({ body: JSON.stringify({ token }) }),
  );
  expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
});
it('creates a new invited account without exposing a public client signup', async () => {
  const { user, fetcher } = setup(
    `/invitations/accept#token=${token}`,
    (path) =>
      Promise.resolve(
        path.endsWith('/me')
          ? json({}, 401)
          : json({
              user: { id: first },
              organizationId: first,
              membership: { id: first, role: 'CLIENT', status: 'ACTIVE' },
            }),
      ),
  );
  await user.type(
    await screen.findByLabelText('Your name'),
    ' Synthetic Contact ',
  );
  await user.type(
    screen.getByLabelText('Password'),
    'Synthetic invited password',
  );
  await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
  expect(
    await screen.findByText('Your invitation was accepted.'),
  ).toBeVisible();
  expect(fetcher).toHaveBeenCalledWith(
    '/api/v1/invitations/accept',
    expect.objectContaining({
      body: JSON.stringify({
        token,
        name: 'Synthetic Contact',
        password: 'Synthetic invited password',
      }),
    }),
  );
});
it.each(['/invitations/accept', '/password-reset/confirm'])(
  'fails closed when a bearer is missing at %s',
  async (path) => {
    const { fetcher } = setup(path, () => Promise.resolve(json({}, 401)));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This link is missing or invalid',
    );
    expect(
      screen.queryByRole('button', {
        name: /Accept invitation|Reset password/,
      }),
    ).not.toBeInTheDocument();
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(
      false,
    );
  },
);
it('does not submit a mutation after malformed CSRF bootstrap or expose its text', async () => {
  const fetcher = vi.fn().mockResolvedValue(json({ csrfToken: '' }));
  vi.stubGlobal('fetch', fetcher);
  await expect(
    request('/auth/login', {
      email: 'owner@example.test',
      password: 'synthetic',
    }),
  ).rejects.toThrow('The request could not be completed.');
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('ignores late identity reads started before logout', async () => {
  let finishMe!: (value: Response) => void;
  let finishLogout!: (value: Response) => void;
  let count = 0;
  const { user } = setup('/workspace', (path) => {
    if (path.endsWith('/me'))
      return ++count === 1
        ? Promise.resolve(json(identity))
        : new Promise((resolve) => {
            finishMe = resolve;
          });
    if (path.endsWith('/logout'))
      return new Promise((resolve) => {
        finishLogout = resolve;
      });
    return Promise.resolve(scoped(path));
  });
  await screen.findByRole('heading', { name: 'Synthetic Firm' });
  // Hold a refresh read just before triggering the click that clears identity.
  const button = screen.getByRole('button', { name: 'Sign out' });
  act(() => {
    window.dispatchEvent(new Event('focus'));
    button.click();
  });
  await waitFor(() => expect(count).toBe(2));
  await act(async () => {
    finishMe(json(identity));
    await Promise.resolve();
  });
  expect(screen.queryByText(/owner@example.test/)).not.toBeInTheDocument();
  await act(async () => {
    finishLogout(new Response(null, { status: 204 }));
    await Promise.resolve();
  });
  expect(
    await screen.findByText('Sign in to access your workspaces.'),
  ).toBeVisible();
  // Automatic observations remain paused until an explicit recheck or login.
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(count).toBe(2);
  await user.click(screen.getByRole('button', { name: 'Check session again' }));
  expect(count).toBe(3);
  await act(async () => {
    finishMe(json({}, 401));
    await Promise.resolve();
  });
});
it('suppresses focus/visibility identity reads throughout uncertain logout, and allows explicit recovery', async () => {
  let finishLogout!: (value: Response) => void;
  const { user, fetcher } = setup('/workspace', (path) =>
    path.endsWith('/logout')
      ? new Promise((resolve) => {
          finishLogout = resolve;
        })
      : Promise.resolve(path.endsWith('/me') ? json(identity) : scoped(path)),
  );
  await screen.findByRole('heading', { name: 'Synthetic Firm' });
  await user.click(screen.getByRole('button', { name: 'Sign out' }));
  act(() => {
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(
    fetcher.mock.calls.filter(([path]) => path.endsWith('/me')),
  ).toHaveLength(1);
  expect(screen.queryByText(/owner@example.test/)).not.toBeInTheDocument();
  await act(async () => {
    finishLogout(json({ error: { code: 'SERVICE_UNAVAILABLE' } }, 503));
    await Promise.resolve();
  });
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Sign-out could not be confirmed',
  );
  expect(screen.getByRole('alert')).not.toHaveTextContent('email');
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(
    fetcher.mock.calls.filter(([path]) => path.endsWith('/me')),
  ).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: 'Check session again' }));
  expect(await screen.findByText(/owner@example.test/)).toBeVisible();
});
it('keeps invited-account login errors and fields after a delayed 401 identity refresh', async () => {
  let finishMe!: (value: Response) => void;
  let observations = 0;
  const { user } = setup(`/invitations/accept#token=${token}`, (path) => {
    if (path.endsWith('/me'))
      return ++observations === 1
        ? Promise.resolve(json({}, 401))
        : new Promise((resolve) => {
            finishMe = resolve;
          });
    return Promise.resolve(
      json({ error: { code: 'INVALID_CREDENTIALS' } }, 401),
    );
  });
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'I already have an account' }),
    ).toBeEnabled(),
  );
  await user.click(
    screen.getByRole('button', { name: 'I already have an account' }),
  );
  await user.type(screen.getByLabelText('Email'), 'owner@example.test');
  await user.type(screen.getByLabelText('Password'), 'incorrect password');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Email or password is incorrect',
  );
  expect(screen.getByLabelText('Email')).toHaveValue('owner@example.test');
  expect(screen.getByLabelText('Password')).toHaveValue('');
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
  await act(async () => {
    finishMe(json({}, 401));
    await Promise.resolve();
  });
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Email or password is incorrect',
  );
  expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
});
it('preserves acceptance errors across delayed 403 revalidation and blocks while authority is unknown', async () => {
  let finishMe!: (value: Response) => void;
  let observations = 0;
  const { user } = setup(`/invitations/accept#token=${token}`, (path) => {
    if (path.endsWith('/me'))
      return ++observations === 1
        ? Promise.resolve(json(identity))
        : new Promise((resolve) => {
            finishMe = resolve;
          });
    return Promise.resolve(json({ error: { code: 'CSRF_INVALID' } }, 403));
  });
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Accept invitation' }),
    ).toBeEnabled(),
  );
  await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Access was denied',
  );
  expect(
    screen.getByRole('button', { name: 'Accept invitation' }),
  ).toBeDisabled();
  await act(async () => {
    finishMe(json(identity));
    await Promise.resolve();
  });
  expect(screen.getByRole('alert')).toHaveTextContent('Access was denied');
  expect(
    screen.getByRole('button', { name: 'Accept invitation' }),
  ).toBeEnabled();
});
it('preserves unsent invitation fields during focus revalidation', async () => {
  let finishMe!: (value: Response) => void;
  let observations = 0;
  const { user } = setup(`/invitations/accept#token=${token}`, () =>
    ++observations === 1
      ? Promise.resolve(json({}, 401))
      : new Promise((resolve) => {
          finishMe = resolve;
        }),
  );
  await waitFor(() => expect(screen.getByLabelText('Your name')).toBeEnabled());
  await user.type(screen.getByLabelText('Your name'), 'Unsent Contact');
  await user.type(
    screen.getByLabelText('Password'),
    'Unsent synthetic password',
  );
  act(() => {
    window.dispatchEvent(new Event('focus'));
  });
  expect(screen.getByLabelText('Your name')).toHaveValue('Unsent Contact');
  expect(screen.getByLabelText('Password')).toBeDisabled();
  await act(async () => {
    finishMe(json({}, 401));
    await Promise.resolve();
  });
  expect(screen.getByLabelText('Password')).toHaveValue(
    'Unsent synthetic password',
  );
  expect(screen.getByLabelText('Password')).toBeEnabled();
});
it('prevents invitation mode changes and duplicate POSTs throughout a deferred submission', async () => {
  let finish!: (value: Response) => void;
  const { user, fetcher } = setup(
    `/invitations/accept#token=${token}`,
    (path) =>
      path.endsWith('/me')
        ? Promise.resolve(json({}, 401))
        : new Promise((resolve) => {
            finish = resolve;
          }),
  );
  await waitFor(() => expect(screen.getByLabelText('Your name')).toBeEnabled());
  await user.type(screen.getByLabelText('Your name'), 'Contact');
  await user.type(
    screen.getByLabelText('Password'),
    'Synthetic invited password',
  );
  await user.click(screen.getByRole('button', { name: 'Accept invitation' }));
  const toggle = screen.getByRole('button', {
    name: 'I already have an account',
  });
  expect(toggle).toBeDisabled();
  await user.dblClick(toggle);
  expect(screen.getByLabelText('Your name')).toBeDisabled();
  expect(
    fetcher.mock.calls.filter(([path]) => path.endsWith('/accept')),
  ).toHaveLength(1);
  await act(async () => {
    finish(json({ error: { code: 'INVITATION_INVALID' } }, 400));
    await Promise.resolve();
  });
  expect(toggle).toBeEnabled();
});
it('hides retained workspace data on failed background refetch and provides retry', async () => {
  let fail = false;
  const { user, client } = setup('/workspace', (path) =>
    Promise.resolve(
      path.endsWith('/me')
        ? json(identity)
        : fail
          ? json({ error: { code: 'INTERNAL_ERROR' } }, 500)
          : scoped(path),
    ),
  );
  await screen.findByRole('heading', { name: 'Synthetic Firm' });
  fail = true;
  await act(async () => {
    await client.refetchQueries({ queryKey: ['workspace'] });
  });
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Workspace access could not be confirmed',
  );
  expect(
    screen.queryByRole('heading', { name: 'Synthetic Firm' }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByText(/Your workspace access is active/),
  ).not.toBeInTheDocument();
  fail = false;
  await user.click(
    screen.getByRole('button', { name: 'Retry workspace access' }),
  );
  expect(
    await screen.findByRole('heading', { name: 'Synthetic Firm' }),
  ).toBeVisible();
});
it('uses a general unavailable message for login 503', async () => {
  const { user } = setup('/login', (path) =>
    Promise.resolve(
      path.endsWith('/me')
        ? json({}, 401)
        : json({ error: { code: 'SERVICE_UNAVAILABLE' } }, 503),
    ),
  );
  await user.type(screen.getByLabelText('Email'), 'owner@example.test');
  await user.type(screen.getByLabelText('Password'), 'synthetic');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This service is temporarily unavailable',
  );
  expect(screen.getByRole('alert')).not.toHaveTextContent('email delivery');
});

it.each(['reset', 'invitation'] as const)(
  'preserves the newer %s link when an earlier submission completes',
  async (kind) => {
    const route =
      kind === 'reset' ? '/password-reset/confirm' : '/invitations/accept';
    const label = kind === 'reset' ? 'New password' : 'Password';
    const button = kind === 'reset' ? 'Reset password' : 'Accept invitation';
    const newerToken = 'B'.repeat(43);
    let finish!: (response: Response) => void;
    let submissions = 0;
    const accepted = () =>
      kind === 'reset'
        ? new Response(null, { status: 204 })
        : json({
            user: { id: first },
            organizationId: first,
            membership: { id: first, role: 'CLIENT', status: 'ACTIVE' },
          });
    const { user, fetcher } = setup(`${route}#token=${token}`, (path) => {
      if (path.endsWith('/me')) return Promise.resolve(json({}, 401));
      return ++submissions === 1
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve(accepted());
    });
    await waitFor(() => expect(screen.getByLabelText(label)).toBeEnabled());
    if (kind === 'invitation')
      await user.type(screen.getByLabelText('Your name'), 'First Contact');
    await user.type(screen.getByLabelText(label), 'First synthetic password');
    await user.click(screen.getByRole('button', { name: button }));
    act(() => {
      captureRouteToken(route, `#token=${newerToken}`);
    });
    // Link changes reset fields while the same route retains its submission gate.
    expect(screen.getByLabelText(label)).toHaveValue('');
    expect(screen.getByLabelText(label)).toBeDisabled();
    expect(submissions).toBe(1);
    await act(async () => {
      finish(accepted());
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByLabelText(label)).toBeEnabled());
    expect(
      screen.queryByText(/This link is missing or invalid/),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(
        /Your password was reset|Your invitation was accepted/,
      ),
    ).not.toBeInTheDocument();
    if (kind === 'invitation')
      await user.type(screen.getByLabelText('Your name'), 'Second Contact');
    await user.type(screen.getByLabelText(label), 'Second synthetic password');
    await user.click(screen.getByRole('button', { name: button }));
    await screen.findByText(
      kind === 'reset'
        ? 'Your password was reset. Sign in with your new password.'
        : 'Your invitation was accepted.',
    );
    const posts = fetcher.mock.calls.filter(
      ([, init]) => init?.method === 'POST',
    );
    expect(posts).toHaveLength(2);
    expect(JSON.parse(posts[0]![1]!.body as string)).toMatchObject({ token });
    expect(JSON.parse(posts[1]![1]!.body as string)).toMatchObject({
      token: newerToken,
    });
  },
);
