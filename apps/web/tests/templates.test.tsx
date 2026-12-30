import { emptyDashboard } from './fixtures/dashboard';
import { useState } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { AppRoutes } from '../src/app/Routes';
import { TemplatesPanel } from '../src/features/templates/TemplatesPanel';
import {
  emptyTemplateDraft,
  newTemplateValues,
  validateTemplate,
} from '../src/features/templates/template-draft';
import type { Template } from '../src/api/templates';

const org = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4061';
const id = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4062';
const other = '7b0e5826-8f37-49d9-9f66-cc8e2fcd4063';
const date = '2026-12-29T00:00:00.000Z';
const template: Template = {
  id,
  name: 'Synthetic monthly',
  description: 'DEMO requirements',
  revision: 1,
  archivedAt: null,
  createdAt: date,
  updatedAt: date,
  items: [
    {
      id: org,
      label: 'Bank statement',
      instructions: 'Synthetic only',
      order: 0,
    },
  ],
};
const organization = {
  id: org,
  name: 'Demo Firm',
  timezone: 'UTC',
  remindersEnabled: true,
};
const identity = {
  user: { id, displayName: 'Demo Owner', email: 'owner@example.test' },
  session: { expiresAt: '2099-01-01T00:00:00.000Z' },
  workspaces: [{ organization, membership: { id, role: 'OWNER' } }],
};
const workspace = {
  organization,
  membership: { id, role: 'OWNER', clientId: null },
};
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
const page = (items: unknown[] = [], total = items.length) => ({
  items,
  total,
  limit: 20,
  offset: 0,
});
function Standalone() {
  const [draft, updateDraft] = useState(emptyTemplateDraft);
  return (
    <TemplatesPanel
      organizationId={org}
      draft={draft}
      updateDraft={updateDraft}
    />
  );
}
function setup(
  handler: (path: string, init?: RequestInit) => Response | Promise<Response>,
  routes = false,
) {
  const fetcher = vi.fn(async (path: string, init?: RequestInit) => {
    if (path.includes('/dashboard?')) return json(emptyDashboard);
    if (path.endsWith('/csrf')) return json({ csrfToken: 'synthetic-proof' });
    if (/\/(members|invitations|clients|audit-events|requests)\?/.test(path))
      return json(page());
    return handler(path, init);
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
const mutations = (fetcher: ReturnType<typeof setup>['fetcher']) =>
  fetcher.mock.calls.filter(([, init]) => init?.method);
const body = (init?: RequestInit): unknown =>
  JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
const normal = (path: string) =>
  json(path.endsWith(id) ? { template } : page([template]));

it('loads bounded searchable active/archived/all pages, resets filters and hides failed pages', async () => {
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup((path) =>
    path.includes('offset=20')
      ? json({ error: { code: 'INTERNAL_ERROR', message: 'PRIVATE SQL' } }, 500)
      : path.includes('status=archived')
        ? json(page())
        : new Promise((resolve) => {
            finish = resolve;
          }),
  );
  expect(screen.getByRole('status')).toHaveTextContent('Loading templates');
  await act(async () => {
    finish(json(page([template], 21)));
    await Promise.resolve();
  });
  await user.click(await screen.findByRole('button', { name: 'Next' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: template.name })).toBeNull();
  expect(screen.queryByText('PRIVATE SQL')).toBeNull();
  await user.selectOptions(
    screen.getByLabelText('Template status'),
    'archived',
  );
  await screen.findByText('No templates match these filters.');
  await user.type(screen.getByLabelText('Search templates'), 'A&B');
  await user.click(screen.getByRole('button', { name: 'Search templates' }));
  expect(fetcher).toHaveBeenCalledWith(
    expect.stringContaining('search=A%26B&status=archived&limit=20&offset=0'),
    expect.anything(),
  );
  await user.selectOptions(screen.getByLabelText('Template status'), 'all');
  await user.click(
    screen.getByRole('button', { name: 'Reset template filters' }),
  );
  expect(screen.getByLabelText('Search templates')).toHaveValue('');
  expect(screen.getByLabelText('Template status')).toHaveValue('active');
});

it('validates empty and duplicate labels accessibly; keyboard reorders and sends normalized definitions once', async () => {
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup((_path, init) =>
    init?.method
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : json(page()),
  );
  await user.click(screen.getByRole('button', { name: 'Create template' }));
  await user.click(screen.getByRole('button', { name: 'Create template' }));
  expect(screen.getByLabelText('Template name')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(screen.getByLabelText('Document label 1')).toHaveAccessibleDescription(
    'Use a unique, nonempty label of at most 160 characters.',
  );
  await user.type(screen.getByLabelText('Template name'), '  Demo template  ');
  await user.type(screen.getByLabelText('Document label 1'), ' Bank ');
  await user.click(screen.getByRole('button', { name: 'Add document' }));
  await user.type(screen.getByLabelText('Document label 2'), 'bank');
  await user.click(screen.getByRole('button', { name: 'Create template' }));
  expect(screen.getByLabelText('Document label 2')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(mutations(fetcher)).toHaveLength(0);
  await user.clear(screen.getByLabelText('Document label 2'));
  await user.type(screen.getByLabelText('Document label 2'), ' Receipts ');
  await user.type(
    screen.getByLabelText('Item instructions 2'),
    ' Demo instructions ',
  );
  screen.getByRole('button', { name: 'Move item 2 up' }).focus();
  await user.keyboard('{Enter}');
  expect(screen.getByLabelText('Document label 1')).toHaveValue(' Receipts ');
  expect(screen.getByLabelText('Document label 1')).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Create template' }));
  expect(screen.getByRole('button', { name: 'Working…' })).toBeDisabled();
  expect(
    screen.getByRole('button', { name: 'Back to templates' }),
  ).toBeDisabled();
  await waitFor(() => expect(mutations(fetcher)).toHaveLength(1));
  expect(body(mutations(fetcher)[0]![1])).toEqual({
    name: 'Demo template',
    description: null,
    items: [
      { label: 'Receipts', instructions: 'Demo instructions' },
      { label: 'Bank', instructions: null },
    ],
  });
  expect(mutations(fetcher)[0]![1]).toMatchObject({
    headers: { 'X-CSRF-Token': 'synthetic-proof' },
  });
  await act(async () => {
    finish(json({ template }, 201));
    await Promise.resolve();
  });
  await screen.findByText('Template created.');
});

it('adds/removes requirements, enforces the last-item guard, and resets the new form', async () => {
  const { user } = setup(() => json(page()));
  await user.click(screen.getByRole('button', { name: 'Create template' }));
  expect(screen.getByRole('button', { name: 'Remove item 1' })).toBeDisabled();
  await user.type(screen.getByLabelText('Template name'), 'Unsent');
  await user.click(screen.getByRole('button', { name: 'Add document' }));
  await user.type(screen.getByLabelText('Document label 2'), 'Surviving item');
  screen.getByRole('button', { name: 'Remove item 1' }).focus();
  await user.keyboard('{Enter}');
  expect(screen.queryByLabelText('Document label 2')).toBeNull();
  expect(screen.getByLabelText('Document label 1')).toHaveValue(
    'Surviving item',
  );
  expect(screen.getByLabelText('Document label 1')).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Add document' }));
  screen.getByRole('button', { name: 'Remove item 2' }).focus();
  await user.keyboard('{Enter}');
  expect(screen.queryByLabelText('Document label 2')).toBeNull();
  expect(screen.getByLabelText('Document label 1')).toHaveFocus();
  await user.click(screen.getByRole('button', { name: 'Reset template form' }));
  expect(screen.getByLabelText('Template name')).toHaveValue('');
});

it('checks all field/count limits and case-insensitive uniqueness before submission', () => {
  const values = newTemplateValues();
  values.name = 'x'.repeat(161);
  values.description = 'x'.repeat(4001);
  values.items[0] = {
    key: id,
    label: 'x'.repeat(161),
    instructions: 'x'.repeat(4001),
  };
  expect(validateTemplate(values)).toEqual([
    'name',
    'description',
    'items.0.label',
    'items.0.instructions',
  ]);
  values.name = 'Demo';
  values.description = '';
  values.items = [
    { key: id, label: 'Bank', instructions: '' },
    { key: org, label: ' bank ', instructions: '' },
  ];
  expect(validateTemplate(values)).toEqual(['items.0.label', 'items.1.label']);
  values.items = [];
  expect(validateTemplate(values)).toEqual(['items']);
  values.items = Array.from({ length: 101 }, (_, i) => ({
    key: String(i),
    label: String(i),
    instructions: '',
  }));
  expect(validateTemplate(values)).toEqual(['items']);
  values.name = 'Demo\0';
  expect(validateTemplate(values)).toContain('name');
});

it('keeps the original revision and unsaved edits after 409 until a deliberate refresh', async () => {
  let current = template;
  const { user, fetcher } = setup((path, init) => {
    if (init?.method === 'PATCH') {
      current = { ...template, name: 'Changed elsewhere', revision: 2 };
      return json(
        { error: { code: 'TEMPLATE_CONFLICT', message: 'PRIVATE VALUE' } },
        409,
      );
    }
    return json(path.endsWith(id) ? { template: current } : page([template]));
  });
  await user.click(await screen.findByRole('button', { name: template.name }));
  await user.clear(await screen.findByLabelText('Template name'));
  await user.type(screen.getByLabelText('Template name'), 'My unsaved edit');
  await user.click(screen.getByRole('button', { name: 'Save template' }));
  await screen.findByRole('alert');
  expect(body(mutations(fetcher)[0]![1])).toMatchObject({
    expectedRevision: 1,
  });
  expect(screen.getByLabelText('Template name')).toHaveValue('My unsaved edit');
  expect(screen.getByRole('button', { name: 'Save template' })).toBeDisabled();
  expect(screen.queryByText('PRIVATE VALUE')).toBeNull();
  await user.click(
    screen.getByRole('button', {
      name: 'Discard changes and refresh template',
    }),
  );
  await screen.findByText('Latest template loaded. Unsaved changes discarded.');
  expect(screen.getByLabelText('Template name')).toHaveValue(
    'Changed elsewhere',
  );
  expect(screen.getByRole('button', { name: 'Save template' })).toBeEnabled();
});

it('requires archive confirmation, preserves snapshots in its warning and renders archived records read-only', async () => {
  const { user, fetcher } = setup((path) =>
    path.endsWith('/archive')
      ? json({ template: { ...template, archivedAt: date, revision: 2 } })
      : normal(path),
  );
  await user.click(await screen.findByRole('button', { name: template.name }));
  await user.click(
    await screen.findByRole('button', { name: 'Archive template' }),
  );
  const confirm = screen.getByRole('group', {
    name: 'Confirm template archive',
  });
  expect(confirm).toHaveTextContent('unavailable for future requests');
  expect(confirm).toHaveTextContent(
    'Existing request snapshots remain unchanged',
  );
  expect(confirm).not.toHaveTextContent(/recurring/i);
  expect(mutations(fetcher)).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'Cancel archive' }));
  expect(screen.queryByRole('button', { name: 'Confirm archive' })).toBeNull();
  await user.click(screen.getByRole('button', { name: 'Archive template' }));
  await user.click(screen.getByRole('button', { name: 'Confirm archive' }));
  await screen.findByText('Template archived.');
  expect(screen.getByLabelText('Template name')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Archive template' })).toBeNull();
  expect(mutations(fetcher)).toHaveLength(1);
});

it('associates server validation paths with fields without echoing raw server messages', async () => {
  const { user } = setup((path, init) =>
    init?.method
      ? json(
          {
            error: {
              code: 'VALIDATION_ERROR',
              fields: ['description', 'items.0.instructions'],
              message: 'PRIVATE ERROR',
            },
          },
          422,
        )
      : normal(path),
  );
  await user.click(await screen.findByRole('button', { name: template.name }));
  await user.click(
    await screen.findByRole('button', { name: 'Save template' }),
  );
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Template description')).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  expect(
    screen.getByLabelText('Item instructions 1'),
  ).toHaveAccessibleDescription(
    'Use at most 4000 characters without NUL characters.',
  );
  expect(screen.queryByText('PRIVATE ERROR')).toBeNull();
});

it.each([401, 403, 404])(
  'refreshes authority on scoped %s errors',
  async (status) => {
    const listener = vi.fn();
    window.addEventListener('identity-invalid', listener);
    try {
      setup(() => json({ error: { code: 'FORBIDDEN' } }, status));
      await screen.findByRole('alert');
      expect(listener).toHaveBeenCalledOnce();
    } finally {
      window.removeEventListener('identity-invalid', listener);
    }
  },
);

it('client roles cannot mount template controls or fetch private templates', async () => {
  const { fetcher } = setup(
    (path) =>
      json(
        path.endsWith('/me')
          ? {
              ...identity,
              workspaces: [
                { organization, membership: { id, role: 'CLIENT' } },
              ],
            }
          : { ...workspace, membership: { id, role: 'CLIENT', clientId: id } },
      ),
    true,
  );
  await screen.findByText('Role: CLIENT');
  expect(screen.queryByRole('region', { name: 'Templates' })).toBeNull();
  expect(fetcher.mock.calls.some(([path]) => path.includes('/templates'))).toBe(
    false,
  );
});

it('hides drafts during authority checks and preserves the original revision through a same-scope refresh', async () => {
  let finish!: (response: Response) => void;
  let held = false;
  let current = template;
  const { user, fetcher } = setup((path, init) => {
    if (path.endsWith('/me'))
      return held
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : json(identity);
    if (path.includes('/templates'))
      return init?.method
        ? json({ template: current })
        : json(path.endsWith(id) ? { template: current } : page([current]));
    return json(workspace);
  }, true);
  await user.click(await screen.findByRole('button', { name: template.name }));
  await user.type(await screen.findByLabelText('Template name'), ' unsent');
  current = { ...template, revision: 2, name: 'Changed elsewhere' };
  held = true;
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await screen.findByText('Checking your session…');
  expect(screen.queryByLabelText('Template name')).toBeNull();
  held = false;
  await act(async () => {
    finish(json(identity));
    await Promise.resolve();
  });
  expect(await screen.findByLabelText('Template name')).toHaveValue(
    `${template.name} unsent`,
  );
  await user.click(screen.getByRole('button', { name: 'Save template' }));
  await waitFor(() => expect(mutations(fetcher)).toHaveLength(1));
  expect(body(mutations(fetcher)[0]![1])).toMatchObject({
    expectedRevision: 1,
  });
});

it.each(['success', 'failure'])(
  'keeps a pending save fenced across refresh and retains deferred %s feedback',
  async (outcome) => {
    let finish!: (response: Response) => void;
    const { user, fetcher } = setup((path, init) => {
      if (init?.method)
        return new Promise((resolve) => {
          finish = resolve;
        });
      return path.endsWith('/me')
        ? json(identity)
        : path.includes('/templates')
          ? normal(path)
          : json(workspace);
    }, true);
    await user.click(
      await screen.findByRole('button', { name: template.name }),
    );
    await user.click(
      await screen.findByRole('button', { name: 'Save template' }),
    );
    await waitFor(() => expect(mutations(fetcher)).toHaveLength(1));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await Promise.resolve();
    });
    await screen.findByLabelText('Template name');
    expect(screen.getByRole('button', { name: 'Working…' })).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'Back to templates' }),
    ).toBeDisabled();
    await act(async () => {
      finish(
        outcome === 'success'
          ? json({ template: { ...template, revision: 2 } })
          : json({ error: { code: 'TEMPLATE_CONFLICT' } }, 409),
      );
      await Promise.resolve();
    });
    if (outcome === 'success') await screen.findByText('Template saved.');
    else await screen.findByRole('alert');
    expect(mutations(fetcher)).toHaveLength(1);
  },
);

it.each([
  'account',
  'membership',
  'role',
  'revocation',
  'identity-error',
  'workspace-error',
])('discards drafts after %s authority changes', async (change) => {
  let changed = false;
  const { user } = setup((path) => {
    if (path.endsWith('/me')) {
      if (changed && change === 'identity-error') return json({}, 500);
      return json(
        !changed
          ? identity
          : change === 'account'
            ? { ...identity, user: { ...identity.user, id: other } }
            : change === 'membership' || change === 'role'
              ? {
                  ...identity,
                  workspaces: [
                    {
                      organization,
                      membership: {
                        id: change === 'membership' ? other : id,
                        role: change === 'role' ? 'STAFF' : 'OWNER',
                      },
                    },
                  ],
                }
              : change === 'revocation'
                ? { ...identity, workspaces: [] }
                : identity,
      );
    }
    if (path.includes('/templates')) return normal(path);
    if (changed && change === 'workspace-error') return json({}, 500);
    return json(
      changed && change === 'role'
        ? { ...workspace, membership: { id, role: 'STAFF', clientId: null } }
        : workspace,
    );
  }, true);
  await user.click(await screen.findByRole('button', { name: template.name }));
  await user.clear(await screen.findByLabelText('Template name'));
  await user.type(
    screen.getByLabelText('Template name'),
    'Private unsent draft',
  );
  changed = true;
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  if (change === 'revocation')
    await screen.findByText(/You have no accessible workspaces/);
  else if (change.endsWith('error')) await screen.findByRole('alert');
  else await screen.findByRole('button', { name: 'Create template' });
  expect(screen.queryByDisplayValue('Private unsent draft')).toBeNull();
  changed = false;
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    await Promise.resolve();
  });
  await user.click(await screen.findByRole('button', { name: template.name }));
  expect(await screen.findByLabelText('Template name')).toHaveValue(
    template.name,
  );
});

it('fences late mutation completion after switching away from and back to the workspace', async () => {
  const multiple = {
    ...identity,
    workspaces: [
      ...identity.workspaces,
      {
        organization: { ...organization, id: other, name: 'Other firm' },
        membership: { id: other, role: 'STAFF' },
      },
    ],
  };
  let finish!: (response: Response) => void;
  const { user, fetcher } = setup((path, init) => {
    if (init?.method)
      return new Promise((resolve) => {
        finish = resolve;
      });
    if (path.endsWith('/me')) return json(multiple);
    if (path.includes('/templates')) return normal(path);
    return json(
      path.endsWith(other)
        ? {
            organization: multiple.workspaces[1]!.organization,
            membership: { id: other, role: 'STAFF', clientId: null },
          }
        : workspace,
    );
  }, true);
  await user.click(
    await screen.findByRole('button', { name: 'Create template' }),
  );
  await user.type(screen.getByLabelText('Template name'), 'Old draft');
  await user.type(screen.getByLabelText('Document label 1'), 'Bank');
  await user.click(screen.getByRole('button', { name: 'Create template' }));
  await waitFor(() => expect(mutations(fetcher)).toHaveLength(1));
  await user.selectOptions(screen.getByLabelText('Workspace'), other);
  await screen.findByText('Role: STAFF');
  await user.selectOptions(screen.getByLabelText('Workspace'), org);
  await user.click(
    await screen.findByRole('button', { name: 'Create template' }),
  );
  await user.type(screen.getByLabelText('Template name'), 'New draft');
  await act(async () => {
    finish(json({ template }));
    await Promise.resolve();
  });
  expect(screen.getByLabelText('Template name')).toHaveValue('New draft');
  expect(
    within(screen.getByRole('region', { name: 'Templates' })).getByRole(
      'button',
      { name: 'Create template' },
    ),
  ).toBeEnabled();
});
