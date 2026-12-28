/// <reference lib="dom" />
import { test, expect, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';
import { parseEmail } from '../../src/config/email.js';
import { createDeliveryRunner } from '../../src/modules/notifications/runner.js';
import { createSmtpTransport } from '../../src/modules/notifications/smtp.js';
import { invitationDeliveryEligible } from '../../src/modules/invitations/invitation-store.js';
import { resetDeliveryEligible } from '../../src/modules/auth/password-reset-store.js';
import {
  settings,
  startSink,
  stopSink,
  cleanupSink,
} from '../../../../infra/email/local-email.js';

// Keep bearer fragments out of Playwright navigation URLs and failure logs.
async function openCapturedLink(page: Page, link: string) {
  const target = new URL(link);
  const fragment = target.hash;
  target.hash = '';
  try {
    await page.goto(target.href);
    await page.evaluate((hash) => {
      window.location.hash = hash;
    }, fragment);
  } catch {
    throw new Error('Captured email link could not be opened.');
  }
}

async function sinkJson<T>(url: string): Promise<T> {
  try {
    // The same deadline covers headers and body consumption.
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) throw new Error('Unexpected SMTP sink response.');
    return (await response.json()) as T;
  } catch {
    throw new Error('SMTP sink response unavailable.');
  }
}

test('captured-link navigation failures keep bearer material out of errors', async ({
  page,
}) => {
  await page.route('**/invitations/accept', (route) => route.abort());
  let message = '';
  try {
    await openCapturedLink(
      page,
      `http://127.0.0.1:4178/invitations/accept#token=${'A'.repeat(43)}`,
    );
  } catch (error) {
    message = error instanceof Error ? error.message : 'Unexpected failure';
  }
  expect(message).toBe('Captured email link could not be opened.');
});

test('SMTP sink reads bound stalled headers and bodies', async () => {
  const server = createServer((request, response) => {
    if (request.url === '/body') {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.flushHeaders();
    }
    // Deliberately leave headers/body unfinished until the client deadline.
  });
  server.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Test listener unavailable.');
    for (const path of ['/headers', '/body']) {
      await expect(
        sinkJson(`http://127.0.0.1:${address.port}${path}`),
      ).rejects.toThrow('SMTP sink response unavailable.');
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});

test('M2 mobile exit follows real invitation and recovery mail through SMTP to persisted access and revocation', async ({
  page,
}) => {
  const sink = settings(true);
  const parsed = parseEmail(process.env);
  if (!parsed.config.enabled || parsed.fields.length)
    throw new Error('Test email configuration is required.');
  const origin = 'http://127.0.0.1:4178';
  const owner = ownerFixture('exit-owner');
  const contact = ownerFixture('exit-contact');
  const { persistence } = await openTestPersistence();
  let runner: ReturnType<typeof createDeliveryRunner> | undefined;
  let transport: ReturnType<typeof createSmtpTransport> | undefined;
  try {
    const db = persistence.client;
    transport = createSmtpTransport(parsed.config, origin);
    runner = createDeliveryRunner(
      persistence,
      parsed.config,
      transport,
      {
        'tenant:INVITATION': invitationDeliveryEligible,
        'account:PASSWORD_RESET': resetDeliveryEligible,
      },
      () => {},
    );
    // Read only the actual captured link in Node; never print mail or bearer data.
    async function deliveredLink(jobId: string, route: string) {
      if (!runner) throw new Error('Delivery runner unavailable.');
      await runner.tick();
      const listing = await sinkJson<{
        messages: { ID: string; MessageID: string }[];
      }>(`http://127.0.0.1:${sink.uiPort}/api/v1/messages`);
      const message = listing.messages.find((item) =>
        item.MessageID.includes(jobId),
      );
      if (!message) throw new Error('Expected SMTP message was not captured.');
      const capture = await sinkJson<{ Text: string }>(
        `http://127.0.0.1:${sink.uiPort}/api/v1/message/${message.ID}`,
      );
      const link = capture.Text.match(
        /http:\/\/127\.0\.0\.1:4178\/[^\s]+#token=[A-Za-z0-9_-]{43}/,
      )?.[0];
      if (!link || !link.startsWith(`${origin}/${route}#token=`))
        throw new Error('Expected local bearer link missing.');
      return link;
    }
    await startSink(sink);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/register');
    await page.getByLabel('Your name').fill(owner.name);
    await page.getByLabel('Work email').fill(owner.email);
    await page.getByLabel('Organization name').fill(owner.organizationName);
    await page.getByLabel('Password', { exact: true }).fill(owner.password);
    await page.getByRole('button', { name: 'Create owner account' }).click();
    await expect(page.getByText('You are signed in.')).toBeVisible();
    await page.goto('/workspace');
    await page.getByRole('button', { name: 'Create client' }).click();
    await page.getByLabel('Business name').fill('Synthetic M2 Exit Client');
    await page.getByRole('button', { name: 'Create client' }).click();
    await page
      .getByRole('button', { name: 'Synthetic M2 Exit Client', exact: true })
      .click();
    await page.getByLabel('Invite contact email').fill(contact.email);
    await page
      .getByRole('button', { name: 'Invite contact', exact: true })
      .click();
    await expect(
      page.getByText('Invitation queued for email delivery.'),
    ).toBeVisible();
    const invitation = await db.invitation.findFirstOrThrow({
      where: { email: contact.email },
    });
    const job = await db.notificationJob.findFirstOrThrow({
      where: { sourceId: invitation.id },
    });
    const link = await deliveredLink(job.id, 'invitations/accept');
    expect(
      await db.notificationJob.findUniqueOrThrow({ where: { id: job.id } }),
    ).toMatchObject({ state: 'SENT', payload: null });
    await page.getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(
      page.getByText('Sign in to access your workspaces.'),
    ).toBeVisible();
    await openCapturedLink(page, link);
    await page.getByLabel('Your name').fill(contact.name);
    await page.getByLabel('Password', { exact: true }).fill(contact.password);
    await page
      .getByRole('button', { name: 'Accept invitation', exact: true })
      .click();
    await expect(page.getByText('Your invitation was accepted.')).toBeVisible();
    await page.getByRole('link', { name: 'Open workspace' }).click();
    await expect(page.getByText('Role: CLIENT')).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: owner.organizationName }),
    ).toBeVisible();
    expect(
      (await db.invitation.findUniqueOrThrow({ where: { id: invitation.id } }))
        .consumedAt,
    ).not.toBeNull();
    await page.goto('/password-reset');
    await page.getByLabel('Email', { exact: true }).fill(contact.email);
    await page.getByRole('button', { name: 'Send reset email' }).click();
    await expect(
      page.getByText(
        'If the account is eligible, a password reset email will be sent.',
      ),
    ).toBeVisible();
    const reset = await db.accountNotificationJob.findFirstOrThrow({
      where: { user: { email: contact.email } },
    });
    await openCapturedLink(
      page,
      await deliveredLink(reset.id, 'password-reset/confirm'),
    );
    await page
      .getByLabel('New password')
      .fill('Synthetic replacement exit password!');
    await page
      .getByRole('button', { name: 'Reset password', exact: true })
      .click();
    await expect(
      page.getByText(
        'Your password was reset. Sign in with your new password.',
      ),
    ).toBeVisible();
    expect(
      await db.session.count({
        where: { userId: reset.userId, revokedAt: null },
      }),
    ).toBe(0);
    expect(
      await db.accountNotificationJob.findUniqueOrThrow({
        where: { id: reset.id },
      }),
    ).toMatchObject({ state: 'SENT', payload: null });
    await page.goto('/login');
    await page.getByLabel('Email', { exact: true }).fill(contact.email);
    await page
      .getByLabel('Password', { exact: true })
      .fill('Synthetic replacement exit password!');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByText('Role: CLIENT')).toBeVisible();
    await db.membership.updateMany({
      where: { userId: reset.userId },
      data: { status: 'REVOKED' },
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(
      page.getByText(/You have no accessible workspaces/),
    ).toBeVisible();
    expect(
      await page.evaluate(() => localStorage.length + sessionStorage.length),
    ).toBe(0);
    expect(new URL(page.url()).hash === '').toBe(true);
  } finally {
    try {
      try {
        await runner?.stop();
      } finally {
        transport?.close();
        await stopSink(sink);
        await cleanupSink(sink);
      }
    } finally {
      try {
        await clearTestData(persistence);
      } finally {
        await persistence.close();
      }
    }
  }
});
