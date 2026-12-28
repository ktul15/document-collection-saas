/// <reference lib="dom" />
import { test, expect, type Page } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';
import { parseEmail } from '../../src/config/email.js';
import { decryptPayload } from '../../src/modules/notifications/payload.js';
import { jobContext } from '../../src/modules/notifications/store.js';
import { hashPassword } from '../../src/modules/auth/password.js';
import { hashSessionToken } from '../../src/modules/auth/session-token.js';

async function mutation(page: Page, path: string, body: object) {
  return page.evaluate(
    async ({ path, body }) => {
      const proof = await fetch('/api/v1/auth/csrf', {
        credentials: 'include',
      });
      const { csrfToken } = (await proof.json()) as { csrfToken: string };
      const response = await fetch(`/api/v1${path}`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken,
        },
        body: JSON.stringify(body),
      });
      // Never return bearer material to the browser test reporter.
      return response.status;
    },
    { path, body },
  );
}
async function reflow(page: Page) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
const email = () => {
  const parsed = parseEmail(process.env);
  if (!parsed.config.enabled || parsed.fields.length)
    throw new Error('Browser API email configuration is required.');
  return parsed.config;
};

test('invited client acceptance, safe landing, archive/revocation and multi-workspace switching use real authority', async ({
  page,
}) => {
  const { persistence } = await openTestPersistence();
  const db = persistence.client;
  const fixture = ownerFixture('browser-invite');
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    const org = await db.organization.create({
      data: { name: 'Synthetic Inviting Firm' },
    });
    const client = await db.client.create({
      data: {
        organizationId: org.id,
        businessName: 'Synthetic Client',
        internalNotes: 'INTERNAL_ONLY_FIXTURE',
      },
    });
    const token = randomBytes(32).toString('base64url');
    // A synthetic issuance tests consumption; real producer/mail behavior is covered separately.
    const invitation = await db.invitation.create({
      data: {
        organizationId: org.id,
        clientId: client.id,
        role: 'CLIENT',
        email: fixture.email,
        tokenHash: hashSessionToken(token),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    await page.goto(`/invitations/accept#token=${'A'.repeat(43)}`);
    await page.getByLabel('Your name').fill('Unsent old link');
    await page.evaluate((next) => {
      window.location.hash = `token=${next}`;
    }, token);
    await expect.poll(() => new URL(page.url()).hash === '').toBe(true);
    await expect(page.getByLabel('Your name')).toHaveValue('');
    expect(
      await page.locator('meta[name="referrer"]').getAttribute('content'),
    ).toBe('no-referrer');
    await page.getByLabel('Your name').fill(fixture.name);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await page
      .getByRole('button', { name: 'Accept invitation', exact: true })
      .click();
    await expect(page.getByText('Your invitation was accepted.')).toBeVisible();
    expect(
      (await db.invitation.findUniqueOrThrow({ where: { id: invitation.id } }))
        .consumedAt,
    ).not.toBeNull();
    await page.getByRole('link', { name: 'Open workspace' }).click();
    await expect(page.getByRole('heading', { name: org.name })).toBeVisible();
    await expect(page.getByText('Role: CLIENT')).toBeVisible();
    await expect(page.getByText('INTERNAL_ONLY_FIXTURE')).toHaveCount(0);
    await reflow(page);
    await page.reload();
    await expect(page.getByRole('heading', { name: org.name })).toBeVisible();
    const user = await db.user.findUniqueOrThrow({
      where: { email: fixture.email },
    });
    const other = await db.organization.create({
      data: { name: 'Synthetic Second Firm' },
    });
    await db.membership.create({
      data: { organizationId: other.id, userId: user.id, role: 'STAFF' },
    });
    await page.reload();
    await page.getByLabel('Workspace', { exact: true }).selectOption(other.id);
    await expect(page.getByRole('heading', { name: other.name })).toBeVisible();
    await page.getByLabel('Workspace', { exact: true }).selectOption(org.id);
    await expect(page.getByRole('heading', { name: org.name })).toBeVisible();
    await db.client.update({
      where: { id: client.id },
      data: { archivedAt: new Date() },
    });
    // A focus event rechecks permissions without forcing a page reload.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByRole('heading', { name: org.name })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: other.name })).toBeVisible();
    await db.membership.updateMany({
      where: { userId: user.id },
      data: { status: 'REVOKED' },
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(
      page.getByText(/You have no accessible workspaces/),
    ).toBeVisible();
    await expect(page.getByLabel('Workspace', { exact: true })).toHaveCount(0);
    // A consumed link cannot restore revoked access.
    await page.goto(`/invitations/accept#token=${token}`);
    await page
      .getByRole('button', { name: 'Accept invitation', exact: true })
      .click();
    await expect(page.getByRole('alert')).toContainText(
      'This invitation cannot be accepted',
    );
    await reflow(page);
  } finally {
    try {
      await clearTestData(persistence);
    } finally {
      await persistence.close();
    }
  }
});

test('existing invited account signs in within the scrubbed link and explicitly accepts', async ({
  page,
}) => {
  const { persistence } = await openTestPersistence();
  const db = persistence.client;
  const fixture = ownerFixture('browser-existing');
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    const user = await db.user.create({
      data: {
        email: fixture.email,
        displayName: fixture.name,
        passwordHash: await hashPassword(fixture.password),
      },
    });
    const org = await db.organization.create({
      data: { name: fixture.organizationName },
    });
    const token = randomBytes(32).toString('base64url');
    await db.invitation.create({
      data: {
        organizationId: org.id,
        email: fixture.email,
        role: 'STAFF',
        tokenHash: hashSessionToken(token),
        expiresAt: new Date(Date.now() + 3600000),
      },
    });
    await page.goto(`/invitations/accept#token=${token}`);
    await page
      .getByRole('button', { name: 'I already have an account' })
      .click();
    await page.getByLabel('Email', { exact: true }).fill(fixture.email);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page
      .getByRole('button', { name: 'Accept invitation', exact: true })
      .click();
    await expect(page.getByText('Your invitation was accepted.')).toBeVisible();
    expect(
      await db.membership.count({
        where: { organizationId: org.id, userId: user.id, status: 'ACTIVE' },
      }),
    ).toBe(1);
    await reflow(page);
  } finally {
    try {
      await clearTestData(persistence);
    } finally {
      await persistence.close();
    }
  }
});

test('configured reset request persists, confirms once, revokes the session and permits new-password login', async ({
  page,
}) => {
  const { persistence } = await openTestPersistence();
  const db = persistence.client;
  const fixture = ownerFixture('browser-reset');
  const replacement = 'Replacement synthetic password!';
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/register');
    expect(await mutation(page, '/auth/register', { ...fixture })).toBe(201);
    await page.goto('/password-reset');
    await page.getByLabel('Email', { exact: true }).fill(fixture.email);
    await page.getByRole('button', { name: 'Send reset email' }).click();
    await expect(
      page.getByText(
        'If the account is eligible, a password reset email will be sent.',
      ),
    ).toBeVisible();
    const job = await db.accountNotificationJob.findFirstOrThrow({
      where: { user: { email: fixture.email } },
    });
    const context = {
      ...job,
      lane: 'account' as const,
      scopeId: job.userId,
      sourceId: job.resetTokenId,
    };
    const payload = decryptPayload(email(), jobContext(context), job.payload!);
    await page.goto(`/password-reset/confirm#token=${'A'.repeat(43)}`);
    await page.getByLabel('New password').fill('Unsent old link password');
    await page.evaluate((next) => {
      window.location.hash = `token=${next}`;
    }, payload.token);
    await expect.poll(() => new URL(page.url()).hash === '').toBe(true);
    await expect(page.getByLabel('New password')).toHaveValue('');
    await page.getByLabel('New password').fill(replacement);
    await page
      .getByRole('button', { name: 'Reset password', exact: true })
      .click();
    await expect(
      page.getByText(
        'Your password was reset. Sign in with your new password.',
      ),
    ).toBeVisible();
    expect(
      (
        await db.passwordResetToken.findUniqueOrThrow({
          where: { id: job.resetTokenId },
        })
      ).consumedAt,
    ).not.toBeNull();
    expect(
      await db.session.count({
        where: { userId: job.userId, revokedAt: null },
      }),
    ).toBe(0);
    await page
      .getByRole('link', { name: 'Sign in', exact: true })
      .last()
      .click();
    await page.getByLabel('Email', { exact: true }).fill(fixture.email);
    await page.getByLabel('Password', { exact: true }).fill(fixture.password);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(
      'Email or password is incorrect',
    );
    await page.getByLabel('Password', { exact: true }).fill(replacement);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(
      page.getByRole('heading', { name: fixture.organizationName }),
    ).toBeVisible();
    await page.goto(`/password-reset/confirm#token=${payload.token}`);
    await page.getByLabel('New password').fill(replacement);
    await page
      .getByRole('button', { name: 'Reset password', exact: true })
      .click();
    await expect(page.getByRole('alert')).toContainText(
      'This reset link is invalid',
    );
    await reflow(page);
    await page.reload();
    await expect(page.getByRole('alert')).toContainText(
      'This link is missing or invalid',
    );
    expect(
      await page.evaluate(() => localStorage.length + sessionStorage.length),
    ).toBe(0);
  } finally {
    try {
      await clearTestData(persistence);
    } finally {
      await persistence.close();
    }
  }
});
