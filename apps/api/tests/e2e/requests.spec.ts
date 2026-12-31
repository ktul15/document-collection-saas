/// <reference lib="dom" />
import { randomUUID } from 'node:crypto';
import { parseEmail } from '../../src/config/email.js';
import { createDeliveryRunner } from '../../src/modules/notifications/runner.js';
import { createSmtpTransport } from '../../src/modules/notifications/smtp.js';
import { requestDeliveryEligible } from '../../src/modules/requests/request-notifications.js';
import {
  settings,
  startSink,
  stopSink,
  cleanupSink,
} from '../../../../infra/email/local-email.js';
import { test, expect } from '@playwright/test';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';

test('mobile request UI retries one creation, preserves snapshots, edits and cancels persisted requests', async ({
  page,
}) => {
  const { persistence } = await openTestPersistence();
  const db = persistence.client;
  const fixture = ownerFixture('browser-requests');
  const sink = settings(true);
  const email = parseEmail(process.env);
  if (!email.config.enabled || email.fields.length)
    throw new Error('Test email configuration required.');
  const transport = createSmtpTransport(email.config, 'http://127.0.0.1:4178');
  const runner = createDeliveryRunner(
    persistence,
    email.config,
    transport,
    { 'tenant:NEW_REQUEST': requestDeliveryEligible },
    () => {},
  );
  try {
    await startSink(sink);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/register');
    await page.getByLabel('Your name').fill(fixture.name);
    await page.getByLabel('Work email').fill(fixture.email);
    await page.getByLabel('Organization name').fill(fixture.organizationName);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await page.getByRole('button', { name: 'Create owner account' }).click();
    await expect(page.getByText('You are signed in.')).toBeVisible();
    const owner = await db.user.findUniqueOrThrow({
      where: { email: fixture.email },
    });
    const membership = await db.membership.findFirstOrThrow({
      where: { userId: owner.id },
    });
    const client = await db.client.create({
      data: {
        organizationId: membership.organizationId,
        businessName: 'Synthetic Request Client',
      },
    });
    // Two recipients remain eligible; a third loses access before delivery.
    const contacts = [];
    for (let index = 0; index < 3; index++) {
      const user = await db.user.create({
        data: {
          email: `${randomUUID()}@example.test`,
          displayName: 'Synthetic contact',
          passwordHash: 'SYNTHETIC_HASH',
        },
      });
      contacts.push(
        await db.membership.create({
          data: {
            organizationId: membership.organizationId,
            userId: user.id,
            role: 'CLIENT',
            clientId: client.id,
          },
        }),
      );
    }
    await page.goto('/workspace');
    const templates = page.getByRole('region', {
      name: 'Templates',
      exact: true,
    });
    await page.getByRole('link', { name: 'Templates', exact: true }).click();
    await templates.getByRole('button', { name: 'Create template' }).click();
    await templates.getByLabel('Template name').fill('Synthetic Monthly');
    await templates.getByLabel('Document label 1').fill('Original statement');
    await templates.getByRole('button', { name: 'Add document' }).click();
    await templates.getByLabel('Document label 2').fill('Synthetic receipts');
    await templates.getByRole('button', { name: 'Move item 2 up' }).focus();
    await page.keyboard.press('Enter');
    await expect(templates.getByLabel('Document label 1')).toHaveValue(
      'Synthetic receipts',
    );
    await templates.getByRole('button', { name: 'Create template' }).click();
    await expect(templates.getByText('Template created.')).toBeVisible();
    const template = await db.template.findFirstOrThrow({
      where: { organizationId: membership.organizationId },
    });
    const dashboard = page.getByRole('region', {
      name: 'Overview',
      exact: true,
    });
    await expect(
      dashboard.getByRole('button', { name: 'Open requests: 0', exact: true }),
    ).toBeVisible();
    await expect(
      dashboard.getByText('No upcoming open requests.'),
    ).toBeVisible();
    await page
      .getByRole('button', { name: 'Synthetic Request Client', exact: true })
      .click();
    const overview = page.getByRole('region', {
      name: 'Client request overview',
    });
    await expect(overview).toContainText('0 open');
    const requests = page.getByRole('region', {
      name: 'Requests',
      exact: true,
    });
    await page.getByRole('link', { name: 'Requests', exact: true }).click();
    await requests.getByRole('button', { name: 'Create request' }).click();
    await requests
      .getByLabel('Request title')
      .fill('Synthetic draft to discard');
    await overview
      .getByRole('button', { name: 'View client requests' })
      .click();
    await requests.getByRole('button', { name: 'Keep request draft' }).click();
    await expect(requests.getByLabel('Request title')).toHaveValue(
      'Synthetic draft to discard',
    );
    await overview
      .getByRole('button', { name: 'View client requests' })
      .click();
    await requests
      .getByRole('button', { name: 'Discard draft and view client requests' })
      .click();
    await expect(requests.getByLabel('Filter client ID')).toHaveValue(
      client.id,
    );
    await requests.getByRole('button', { name: 'Create request' }).click();
    await requests.getByLabel('Choose client').selectOption(client.id);
    await requests.getByLabel('Choose template').selectOption(template.id);
    await requests
      .getByRole('button', { name: 'Refresh template preview' })
      .click();
    await expect(
      requests.getByText('Original statement', { exact: false }),
    ).toBeVisible();
    await requests
      .getByLabel('Request title')
      .fill('Synthetic December request');
    await requests.getByLabel('Period label').fill('December 2026');
    await requests.getByLabel('Request due date').fill('2027-01-31');
    await requests
      .getByLabel('Request instructions')
      .fill('Synthetic request instructions');
    // Let the real API commit, then lose its first response. The retry must use the same key.
    const keys: string[] = [];
    let lost = false;
    await page.route(
      `**/api/v1/organizations/${membership.organizationId}/requests`,
      async (route) => {
        if (route.request().method() !== 'POST') {
          await route.continue();
          return;
        }
        keys.push(route.request().headers()['idempotency-key']!);
        if (!lost) {
          lost = true;
          const response = await route.fetch();
          expect(response.status()).toBe(201);
          await route.abort('failed');
        } else await route.continue();
      },
    );
    await requests.getByRole('button', { name: 'Save request' }).click();
    await expect(requests.getByRole('alert')).toContainText(
      'Retry unchanged content',
    );
    await requests
      .getByRole('button', { name: 'Refresh template preview' })
      .click();
    await expect(
      requests.getByRole('heading', { name: 'Template preview · Revision 1' }),
    ).toBeVisible();
    await requests
      .getByLabel('Request title')
      .fill('Synthetic December request  ');
    await requests
      .getByRole('button', { name: 'Retry request creation' })
      .click();
    await expect(
      requests.getByText(
        'Request saved. Email queued; delivery is not confirmed.',
      ),
    ).toBeVisible();
    await expect(overview).toContainText('1 open');
    await expect(
      dashboard.getByRole('button', { name: 'Open requests: 1', exact: true }),
    ).toBeVisible();
    await expect(
      dashboard.getByText('0/2 approved · 0 overdue open', { exact: true }),
    ).toBeVisible();
    await expect(
      dashboard.getByRole('button', {
        name: /Synthetic December request · request.created/,
      }),
    ).toBeVisible();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(
      await db.request.count({
        where: { organizationId: membership.organizationId },
      }),
    ).toBe(1);
    const saved = await db.request.findFirstOrThrow({
      where: { organizationId: membership.organizationId },
    });
    const jobs = await db.notificationJob.findMany({
      where: { requestId: saved.id },
    });
    expect(jobs).toHaveLength(3);
    await db.membership.update({
      where: { id: contacts[2]!.id },
      data: { status: 'REVOKED' },
    });
    for (let index = 0; index < jobs.length; index++)
      expect(await runner.tick()).toBe(true);
    expect(await runner.tick()).toBe(false);
    const terminal = await db.notificationJob.findMany({
      where: { requestId: saved.id },
    });
    expect(terminal.filter((job) => job.state === 'SENT')).toHaveLength(2);
    expect(terminal.filter((job) => job.state === 'SKIPPED')).toHaveLength(1);
    expect(terminal.every((job) => job.payload === null)).toBe(true);
    // Keep captured mail out of assertion diagnostics and artifacts.
    async function sinkJson(url: string): Promise<unknown> {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(1500),
        });
        if (!response.ok) throw new Error();
        return await response.json();
      } catch {
        throw new Error('SMTP capture unavailable.');
      }
    }
    const listing = (await sinkJson(
      `http://127.0.0.1:${sink.uiPort}/api/v1/messages`,
    )) as { messages: { ID: string; MessageID: string }[] };
    expect(listing.messages.length).toBe(2);
    for (const job of terminal.filter((item) => item.state === 'SENT')) {
      const message = listing.messages.find((item) =>
        item.MessageID.includes(job.id),
      );
      if (!message) throw new Error('Expected SMTP capture missing.');
      const capture = (await sinkJson(
        `http://127.0.0.1:${sink.uiPort}/api/v1/message/${message.ID}`,
      )) as { Text: string; To: { Address: string }[]; Attachments: unknown[] };
      const recipient = await db.user.findUniqueOrThrow({
        where: {
          id: contacts.find((item) => item.id === job.recipientMembershipId)!
            .userId,
        },
      });
      expect(
        capture.To.length === 1 && capture.To[0]!.Address === recipient.email,
      ).toBe(true);
      expect(
        JSON.stringify(capture.Text.match(/https?:\/\/\S+/g)) ===
          JSON.stringify(['http://127.0.0.1:4178/workspace']),
      ).toBe(true);
      expect(/token|Synthetic|Original statement/.test(capture.Text)).toBe(
        false,
      );
      expect(capture.Attachments.length).toBe(0);
    }
    await page.reload();
    await expect(
      requests.getByRole('heading', { name: 'Synthetic December request' }),
    ).toBeVisible();
    await templates
      .getByRole('button', { name: 'Synthetic Monthly', exact: true })
      .click();
    await templates
      .getByLabel('Document label 1')
      .fill('Changed source definition');
    await templates.getByRole('button', { name: 'Save template' }).click();
    await expect(templates.getByText('Template saved.')).toBeVisible();
    await templates.getByRole('button', { name: 'Archive template' }).click();
    await templates.getByRole('button', { name: 'Confirm archive' }).click();
    await expect(templates.getByText('Template archived.')).toBeVisible();
    await page.reload();
    await expect(
      requests.getByText('Original statement · MISSING'),
    ).toBeVisible();
    await expect(requests.getByText('Changed source definition')).toHaveCount(
      0,
    );
    await page
      .getByRole('button', { name: 'Synthetic Request Client', exact: true })
      .click();
    await expect(overview).toContainText('1 open');
    await requests.getByLabel('Edit due date').fill('2027-02-15');
    await requests
      .getByLabel('Edit instructions')
      .fill('Synthetic updated instructions');
    await requests
      .getByRole('button', { name: 'Save request changes' })
      .click();
    await expect(requests.getByText('Request saved.')).toBeVisible();
    await expect(overview).toContainText('2027-02-15T23:59:59.999Z');
    await expect(dashboard).toContainText('Feb 15, 2027');
    expect(
      (await db.request.findUniqueOrThrow({ where: { id: saved.id } }))
        .instructions,
    ).toBe('Synthetic updated instructions');
    await requests
      .getByRole('button', { name: 'Cancel request', exact: true })
      .click();
    expect(
      (await db.request.findUniqueOrThrow({ where: { id: saved.id } })).state,
    ).toBe('OPEN');
    await requests
      .getByLabel('Cancellation reason')
      .fill('Synthetic duplicate period');
    await requests
      .getByRole('button', { name: 'Confirm cancellation' })
      .click();
    await expect(requests.getByText('Request cancelled.')).toBeVisible();
    await expect(overview).toContainText('0 open');
    await expect(
      dashboard.getByRole('button', { name: 'Open requests: 0', exact: true }),
    ).toBeVisible();
    await expect(
      dashboard.getByText('0/0 approved · 0 overdue open', { exact: true }),
    ).toBeVisible();
    await expect(
      dashboard.getByText('No upcoming open requests.'),
    ).toBeVisible();
    await expect(overview).toContainText('Open due dates: None – None');
    expect(
      (await db.request.findUniqueOrThrow({ where: { id: saved.id } })).state,
    ).toBe('CANCELLED');
    await expect(
      requests.getByText('request.cancelled ·', { exact: false }),
    ).toBeVisible();
    await expect(requests.getByLabel('Edit due date')).toHaveCount(0);
    await dashboard
      .getByRole('button', { name: 'Completed requests: 0', exact: true })
      .click();
    await expect(requests.getByLabel('Request status')).toHaveValue(
      'COMPLETED',
    );
    expect(new URL(page.url()).searchParams.get('status')).toBe('COMPLETED');
    await requests.getByLabel('Request status').selectOption('CANCELLED');
    await requests.getByRole('button', { name: 'Filter requests' }).click();
    expect(new URL(page.url()).searchParams.get('status')).toBe('CANCELLED');
    await expect(
      requests.getByRole('button', { name: saved.title }),
    ).toBeVisible();
    await expect(
      page.getByText(
        'Uploads, submission history and review controls are unavailable until M4.',
      ),
    ).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() => ({
        local: localStorage.length,
        session: sessionStorage.length,
      })),
    ).toEqual({ local: 0, session: 0 });
    await db.membership.update({
      where: { id: membership.id },
      data: { role: 'CLIENT', clientId: client.id },
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText('Role: CLIENT')).toBeVisible();
    await expect(requests).toHaveCount(0);
    await expect(dashboard).toHaveCount(0);
    expect(
      (
        await page.request.get(
          `/api/v1/organizations/${membership.organizationId}/dashboard`,
        )
      ).status(),
    ).toBe(403);
    expect(
      (
        await page.request.get(
          `/api/v1/organizations/${membership.organizationId}/requests/${saved.id}`,
        )
      ).status(),
    ).toBe(403);
  } finally {
    try {
      await runner.stop();
    } finally {
      transport.close();
      try {
        await stopSink(sink);
        await cleanupSink(sink);
      } finally {
        try {
          await clearTestData(persistence);
        } finally {
          await persistence.close();
        }
      }
    }
  }
});
