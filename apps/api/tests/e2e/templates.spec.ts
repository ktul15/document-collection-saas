/// <reference lib="dom" />
import { randomUUID } from 'node:crypto';
import { test, expect } from '@playwright/test';
import { z } from 'zod';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';

test('template UI persists ordered definitions, handles stale revisions, preserves snapshots and enforces scope', async ({
  page,
}) => {
  const { persistence } = await openTestPersistence();
  const db = persistence.client;
  const fixture = ownerFixture('browser-templates');
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/register');
    await page.getByLabel('Your name').fill(fixture.name);
    await page.getByLabel('Work email').fill(fixture.email);
    await page.getByLabel('Organization name').fill(fixture.organizationName);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await page.getByRole('button', { name: 'Create owner account' }).click();
    await expect(page.getByText('You are signed in.')).toBeVisible();
    await page.goto('/workspace');
    const templates = page.getByRole('region', {
      name: 'Templates',
      exact: true,
    });
    await expect(
      templates.getByText('No templates match these filters.'),
    ).toBeVisible();
    await page.getByRole('link', { name: 'Templates', exact: true }).click();
    await templates.getByRole('button', { name: 'Create template' }).click();
    await templates.getByRole('button', { name: 'Create template' }).click();
    await expect(templates.getByLabel('Template name')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await templates.getByLabel('Template name').fill('Synthetic Monthly');
    await templates
      .getByLabel('Template description')
      .fill('DEMO — NOT REAL FINANCIAL DATA');
    await templates.getByLabel('Document label 1').fill('Bank statement');
    await templates.getByRole('button', { name: 'Add document' }).click();
    await templates.getByLabel('Document label 2').fill(' bank statement ');
    await templates.getByRole('button', { name: 'Create template' }).click();
    await expect(templates.getByLabel('Document label 2')).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    await templates.getByLabel('Document label 2').fill('Receipts');
    await templates
      .getByLabel('Item instructions 2')
      .fill('Synthetic receipts only');
    await templates.getByRole('button', { name: 'Move item 2 up' }).focus();
    await page.keyboard.press('Enter');
    await expect(templates.getByLabel('Document label 1')).toHaveValue(
      'Receipts',
    );
    await expect(templates.getByLabel('Document label 1')).toBeFocused();
    await templates.getByRole('button', { name: 'Create template' }).click();
    await expect(templates.getByText('Template created.')).toBeVisible();
    const saved = await db.template.findFirstOrThrow({
      where: { name: 'Synthetic Monthly' },
      include: { items: { orderBy: { order: 'asc' } } },
    });
    expect(saved.items.map((item) => item.label)).toEqual([
      'Receipts',
      'Bank statement',
    ]);
    expect(saved.items[0]!.instructions).toBe('Synthetic receipts only');
    await page.reload();
    await templates
      .getByRole('button', { name: saved.name, exact: true })
      .click();
    await expect(templates.getByLabel('Document label 1')).toHaveValue(
      'Receipts',
    );
    await templates.getByLabel('Template name').fill('Private unsaved edit');
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(templates.getByLabel('Template name')).toHaveValue(
      'Private unsaved edit',
    );
    expect(
      await page.evaluate(() => ({
        local: localStorage.length,
        session: sessionStorage.length,
      })),
    ).toEqual({ local: 0, session: 0 });

    // Create a real request from the saved template before changing its definition.
    const client = await db.client.create({
      data: {
        organizationId: saved.organizationId,
        businessName: 'Synthetic request client',
      },
    });
    const { csrfToken } = z
      .object({ csrfToken: z.string() })
      .parse(await (await page.request.get('/api/v1/auth/csrf')).json());
    const headers = {
      Origin: 'http://127.0.0.1:4178',
      'X-CSRF-Token': csrfToken,
    };
    const created = await page.request.post(
      `/api/v1/organizations/${saved.organizationId}/requests`,
      {
        headers: { ...headers, 'Idempotency-Key': randomUUID() },
        data: {
          clientId: client.id,
          templateId: saved.id,
          expectedTemplateRevision: saved.revision,
          title: 'Synthetic request',
          periodLabel: 'December 2026',
          dueDate: '2027-01-31',
        },
      },
    );
    expect(created.status()).toBe(201);
    const { request } = z
      .object({ request: z.object({ id: z.uuid() }) })
      .parse(await created.json());
    const snapshot = await db.requestItem.findMany({
      where: { requestId: request.id },
      orderBy: { order: 'asc' },
    });
    const edited = await page.request.patch(
      `/api/v1/organizations/${saved.organizationId}/templates/${saved.id}`,
      {
        headers,
        data: {
          expectedRevision: saved.revision,
          name: 'Changed elsewhere',
          items: [{ label: 'New definition' }],
        },
      },
    );
    expect(edited.status()).toBe(200);
    await templates.getByRole('button', { name: 'Save template' }).click();
    await expect(templates.getByRole('alert')).toContainText(
      'Your changes have not been saved',
    );
    await expect(templates.getByLabel('Template name')).toHaveValue(
      'Private unsaved edit',
    );
    await templates
      .getByRole('button', { name: 'Discard changes and refresh template' })
      .click();
    await expect(templates.getByLabel('Template name')).toHaveValue(
      'Changed elsewhere',
    );
    await expect(templates.getByLabel('Document label 1')).toHaveValue(
      'New definition',
    );
    await templates.getByLabel('Template name').fill('Synthetic Updated');
    await templates.getByRole('button', { name: 'Save template' }).click();
    await expect(templates.getByText('Template saved.')).toBeVisible();
    await templates.getByRole('button', { name: 'Archive template' }).click();
    await expect(
      templates.getByRole('group', { name: 'Confirm template archive' }),
    ).toContainText('Existing request snapshots remain unchanged');
    expect(
      (await db.template.findUniqueOrThrow({ where: { id: saved.id } }))
        .archivedAt,
    ).toBeNull();
    await templates.getByRole('button', { name: 'Confirm archive' }).click();
    await expect(templates.getByText('Template archived.')).toBeVisible();
    await expect(templates.getByLabel('Template name')).toBeDisabled();
    expect(
      await db.requestItem.findMany({
        where: { requestId: request.id },
        orderBy: { order: 'asc' },
      }),
    ).toEqual(snapshot);
    await templates.getByRole('button', { name: 'Back to templates' }).click();
    await expect(
      templates.getByText('No templates match these filters.'),
    ).toBeVisible();
    await templates.getByLabel('Template status').selectOption('archived');
    await templates
      .getByRole('button', { name: 'Synthetic Updated', exact: true })
      .click();
    await expect(templates.getByLabel('Template name')).toBeDisabled();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await templates.getByRole('button', { name: 'Back to templates' }).click();

    // Exercise desktop pages/search/reset with persisted synthetic definitions.
    await db.$transaction(
      Array.from({ length: 21 }, (_, index) =>
        db.template.create({
          data: {
            organizationId: saved.organizationId,
            name: `Synthetic page ${String(index).padStart(2, '0')}`,
            items: {
              create: {
                label: 'Synthetic document',
                order: 0,
              },
            },
          },
        }),
      ),
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    await templates
      .getByRole('button', { name: 'Reset template filters' })
      .click();
    await expect(templates.getByText('1–20 of 21')).toBeVisible();
    await templates.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(templates.getByText('21–21 of 21')).toBeVisible();
    await templates.getByLabel('Search templates').fill('no-match');
    await templates.getByRole('button', { name: 'Search templates' }).click();
    await expect(
      templates.getByText('No templates match these filters.'),
    ).toBeVisible();
    await templates
      .getByRole('button', { name: 'Reset template filters' })
      .click();
    await templates.getByLabel('Template status').selectOption('all');
    await expect(templates.getByText('1–20 of 22')).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);

    const owner = await db.user.findUniqueOrThrow({
      where: { email: fixture.email },
    });
    await db.membership.updateMany({
      where: { userId: owner.id },
      data: { role: 'STAFF' },
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText('Role: STAFF')).toBeVisible();
    await expect(
      templates.getByRole('button', { name: 'Create template' }),
    ).toBeVisible();
    // Foreign tenant IDs still produce safe denials for a staff session.
    const foreign = await db.organization.create({
      data: { name: 'Synthetic foreign firm' },
    });
    const denied = await page.request.get(
      `/api/v1/organizations/${foreign.id}/templates/${saved.id}`,
    );
    expect(denied.status()).toBe(404);
    expect(await denied.text()).not.toContain('Synthetic Updated');
    await db.membership.updateMany({
      where: { userId: owner.id },
      data: { role: 'CLIENT', clientId: client.id },
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText('Role: CLIENT')).toBeVisible();
    await expect(templates).toHaveCount(0);
    expect(
      (
        await page.request.get(
          `/api/v1/organizations/${saved.organizationId}/templates`,
        )
      ).status(),
    ).toBe(403);
  } finally {
    await clearTestData(persistence);
    await persistence.close();
  }
});
