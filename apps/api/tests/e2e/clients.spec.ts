/// <reference lib="dom" />
import { test, expect } from '@playwright/test';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';
import { hashPassword } from '../../src/modules/auth/password.js';

test('mobile client management persists edits, invitations, archive/reactivation and confirmed revocation', async ({
  page,
}) => {
  const { persistence } = await openTestPersistence();
  const db = persistence.client;
  const fixture = ownerFixture('browser-clients');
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
    await page.getByRole('button', { name: 'Create client' }).click();
    await page.getByLabel('Business name').fill('Synthetic UI Client');
    await page.getByLabel('Reference code').fill('DEMO-36');
    await page.getByLabel('Internal notes').fill('SYNTHETIC STAFF NOTE');
    await page.getByRole('button', { name: 'Create client' }).click();
    await page
      .getByRole('button', { name: 'Synthetic UI Client', exact: true })
      .click();
    await expect(page.getByLabel('Internal notes')).toHaveValue(
      'SYNTHETIC STAFF NOTE',
    );
    const client = await db.client.findFirstOrThrow({
      where: { businessName: 'Synthetic UI Client' },
    });
    await page.getByLabel('Business name').fill('Synthetic Edited Client');
    await page.getByLabel('Invite contact email').fill('unsent@example.test');
    const rechecked = page.waitForResponse(
      (response) =>
        response
          .url()
          .endsWith(`/api/v1/organizations/${client.organizationId}`) &&
        response.request().method() === 'GET',
    );
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await rechecked;
    await expect(page.getByLabel('Business name')).toHaveValue(
      'Synthetic Edited Client',
    );
    await expect(page.getByLabel('Invite contact email')).toHaveValue(
      'unsent@example.test',
    );
    await page.getByRole('button', { name: 'Save client' }).click();
    await expect(
      page.getByRole('heading', { name: 'Synthetic Edited Client' }),
    ).toBeVisible();
    expect(
      (await db.client.findUniqueOrThrow({ where: { id: client.id } }))
        .businessName,
    ).toBe('Synthetic Edited Client');
    await page
      .getByLabel('Invite contact email')
      .fill('synthetic-invite-36@example.test');
    await page
      .getByRole('button', { name: 'Invite contact', exact: true })
      .click();
    await expect(
      page.getByText('Invitation queued for email delivery.'),
    ).toBeVisible();
    expect(
      await db.invitation.count({
        where: {
          organizationId: client.organizationId,
          clientId: client.id,
          role: 'CLIENT',
        },
      }),
    ).toBe(1);
    const contact = await db.user.create({
      data: {
        email: 'synthetic-contact-36@example.test',
        displayName: 'Synthetic Contact',
        passwordHash: await hashPassword(fixture.password),
      },
    });
    const membership = await db.membership.create({
      data: {
        organizationId: client.organizationId,
        clientId: client.id,
        userId: contact.id,
        role: 'CLIENT',
        status: 'ACTIVE',
      },
    });
    await page.reload();
    await page
      .getByRole('button', { name: 'Synthetic Edited Client', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Archive client', exact: true })
      .click();
    expect(
      (await db.client.findUniqueOrThrow({ where: { id: client.id } }))
        .archivedAt,
    ).toBeNull();
    await page
      .getByRole('button', { name: 'Confirm archive', exact: true })
      .click();
    await expect(
      page.getByRole('button', { name: 'Reactivate client' }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Invite contact', exact: true }),
    ).toBeDisabled();
    await page
      .getByRole('button', { name: 'Revoke access for Synthetic Contact' })
      .click();
    expect(
      (await db.membership.findUniqueOrThrow({ where: { id: membership.id } }))
        .status,
    ).toBe('ACTIVE');
    await page.getByRole('button', { name: 'Confirm revocation' }).click();
    await expect(page.getByText('Contact access revoked.')).toBeVisible();
    expect(
      (await db.membership.findUniqueOrThrow({ where: { id: membership.id } }))
        .status,
    ).toBe('REVOKED');
    await page
      .getByRole('button', { name: 'Reactivate client', exact: true })
      .click();
    await page.getByRole('button', { name: 'Confirm reactivation' }).click();
    await expect(
      page.getByRole('button', { name: 'Archive client', exact: true }),
    ).toBeVisible();
    expect(
      (await db.membership.findUniqueOrThrow({ where: { id: membership.id } }))
        .status,
    ).toBe('REVOKED');
    await page.getByRole('button', { name: 'Back to clients' }).click();
    await page.getByLabel('Search clients').fill('no-match');
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(
      page.getByText('No clients match these filters.'),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Reset filters' }).click();
    await expect(
      page.getByRole('button', {
        name: 'Synthetic Edited Client',
        exact: true,
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    // A staff session still cannot read a second firm's client, even by UUID.
    const foreign = await db.organization.create({
      data: { name: 'Synthetic Other Firm' },
    });
    const foreignClient = await db.client.create({
      data: {
        organizationId: foreign.id,
        businessName: 'PRIVATE OTHER CLIENT',
        internalNotes: 'PRIVATE OTHER NOTE',
      },
    });
    const owner = await db.user.findUniqueOrThrow({
      where: { email: fixture.email },
    });
    await db.membership.updateMany({
      where: { userId: owner.id, organizationId: client.organizationId },
      data: { role: 'STAFF' },
    });
    const denied = await page.evaluate(
      async ({ orgId, clientId }) => {
        const response = await fetch(
          `/api/v1/organizations/${orgId}/clients/${clientId}`,
        );
        return { status: response.status, body: await response.text() };
      },
      { orgId: foreign.id, clientId: foreignClient.id },
    );
    expect(denied.status).toBe(404);
    expect(denied.body).not.toContain('PRIVATE OTHER');
    // Existing role revocation refreshes identity and removes directory data.
    await db.membership.updateMany({
      where: { userId: owner.id },
      data: { status: 'REVOKED' },
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(
      page.getByText(/You have no accessible workspaces/),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Clients', exact: true }),
    ).toHaveCount(0);
  } finally {
    await clearTestData(persistence);
    await persistence.close();
  }
});
