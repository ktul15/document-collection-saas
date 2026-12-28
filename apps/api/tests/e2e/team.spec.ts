/// <reference lib="dom" />
import { test, expect } from '@playwright/test';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';

test('mobile owner settings, staff invitations and revocation persist; stale authority hides owner controls', async ({
  page,
}) => {
  const { persistence } = await openTestPersistence();
  const db = persistence.client;
  const fixture = ownerFixture('browser-team');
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
    const owner = await db.user.findUniqueOrThrow({
      where: { email: fixture.email },
    });
    const membership = await db.membership.findFirstOrThrow({
      where: { userId: owner.id },
    });
    const orgId = membership.organizationId;
    const staff = await db.user.create({
      data: {
        email: 'synthetic-staff-39@example.test',
        displayName: 'Synthetic Staff',
        passwordHash: owner.passwordHash,
      },
    });
    const staffMembership = await db.membership.create({
      data: { organizationId: orgId, userId: staff.id, role: 'STAFF' },
    });
    await page.reload();
    await page.getByLabel('Workspace name').fill('Synthetic Updated Firm');
    await page.getByLabel('IANA timezone').fill('Asia/Kolkata');
    await page.getByLabel('Enable reminders by default').uncheck();
    await page.getByRole('button', { name: 'Save workspace settings' }).focus();
    await page.keyboard.press('Enter');
    await expect(page.getByText('Workspace settings saved.')).toBeVisible();
    expect(
      await db.organization.findUniqueOrThrow({ where: { id: orgId } }),
    ).toMatchObject({
      name: 'Synthetic Updated Firm',
      timezone: 'Asia/Kolkata',
      remindersEnabled: false,
    });
    await expect(
      page.getByRole('heading', {
        name: 'Synthetic Updated Firm',
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.getByText('Timezone: Asia/Kolkata', { exact: true }),
    ).toBeVisible();
    await expect(
      page
        .getByLabel('Workspace', { exact: true })
        .getByRole('option', { selected: true }),
    ).toHaveText('Synthetic Updated Firm');
    await page.reload();
    await expect(page.getByLabel('Workspace name')).toHaveValue(
      'Synthetic Updated Firm',
    );
    await expect(page.getByLabel('IANA timezone')).toHaveValue('Asia/Kolkata');
    await page
      .getByLabel('Staff email')
      .fill('synthetic-invite-39@example.test');
    await page
      .getByRole('button', { name: 'Invite staff', exact: true })
      .click();
    await expect(
      page.getByText('Staff invitation queued for email delivery.'),
    ).toBeVisible();
    const invitation = await db.invitation.findFirstOrThrow({
      where: { organizationId: orgId, role: 'STAFF' },
    });
    expect(invitation.email).toBe('synthetic-invite-39@example.test');
    await page
      .getByRole('button', {
        name: `Revoke staff invitation for ${invitation.email}`,
      })
      .click();
    expect(
      (await db.invitation.findUniqueOrThrow({ where: { id: invitation.id } }))
        .revokedAt,
    ).toBeNull();
    await page
      .getByRole('button', { name: 'Confirm staff revocation' })
      .click();
    await expect(page.getByText('Staff invitation revoked.')).toBeVisible();
    expect(
      (await db.invitation.findUniqueOrThrow({ where: { id: invitation.id } }))
        .revokedAt,
    ).not.toBeNull();
    await page
      .getByRole('button', { name: 'Revoke staff access for Synthetic Staff' })
      .click();
    expect(
      (
        await db.membership.findUniqueOrThrow({
          where: { id: staffMembership.id },
        })
      ).status,
    ).toBe('ACTIVE');
    await page
      .getByRole('button', { name: 'Confirm staff revocation' })
      .click();
    await expect(page.getByText('Staff access revoked.')).toBeVisible();
    expect(
      (
        await db.membership.findUniqueOrThrow({
          where: { id: staffMembership.id },
        })
      ).status,
    ).toBe('REVOKED');
    await page.getByLabel('Membership status').selectOption('REVOKED');
    await expect(page.getByText(/Synthetic Staff.*REVOKED/)).toBeVisible();
    const refusal = await page.evaluate(
      async ({ orgId, memberId }) => {
        const proof = (await fetch('/api/v1/auth/csrf').then((r) =>
          r.json(),
        )) as { csrfToken: string };
        const response = await fetch(
          `/api/v1/organizations/${orgId}/members/${memberId}`,
          {
            method: 'DELETE',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': proof.csrfToken,
            },
            body: '{}',
          },
        );
        return {
          status: response.status,
          body: (await response.json()) as unknown,
        };
      },
      { orgId, memberId: membership.id },
    );
    expect(refusal).toMatchObject({
      status: 409,
      body: { error: { code: 'LAST_OWNER_REQUIRED' } },
    });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await db.membership.update({
      where: { id: membership.id },
      data: { role: 'STAFF' },
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText('Role: STAFF')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Team and workspace settings' }),
    ).toHaveCount(0);
    const denied = await page.evaluate(async (orgId) => {
      const proof = (await fetch('/api/v1/auth/csrf').then((r) =>
        r.json(),
      )) as { csrfToken: string };
      const responses = await Promise.all([
        fetch(`/api/v1/organizations/${orgId}/members`),
        fetch(`/api/v1/organizations/${orgId}`, {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': proof.csrfToken,
          },
          body: JSON.stringify({ name: 'Unauthorized' }),
        }),
        fetch(`/api/v1/organizations/${orgId}/invitations`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': proof.csrfToken,
          },
          body: JSON.stringify({ role: 'STAFF', email: 'denied@example.test' }),
        }),
      ]);
      return responses.map((response) => response.status);
    }, orgId);
    expect(denied).toEqual([403, 403, 403]);
    expect(
      (await db.organization.findUniqueOrThrow({ where: { id: orgId } })).name,
    ).toBe('Synthetic Updated Firm');
  } finally {
    await clearTestData(persistence);
    await persistence.close();
  }
});
