/// <reference lib="dom" />
import { test, expect } from '@playwright/test';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';

test('mobile owner audit history uses persisted scoped filters and disappears after role downgrade', async ({
  page,
}) => {
  const { persistence } = await openTestPersistence();
  const db = persistence.client;
  const fixture = ownerFixture('browser-audit');
  try {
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
    const member = await db.membership.findFirstOrThrow({
      where: { userId: owner.id },
    });
    await db.auditEvent.createMany({
      data: Array.from({ length: 21 }, () => ({
        organizationId: member.organizationId,
        actorType: 'SYSTEM' as const,
        actorId: null,
        action: 'client.created',
        entityType: 'CLIENT',
        entityId: member.id,
        metadata: {},
      })),
    });
    await page.goto('/workspace');
    const audit = page.getByRole('region', { name: 'Audit history' });
    await expect(audit.getByText('Actor: System').first()).toBeVisible();
    await audit.getByLabel('Audit action').selectOption('client.created');
    await audit.getByRole('button', { name: 'Apply audit filters' }).focus();
    await page.keyboard.press('Enter');
    await expect(audit.getByText('1–20 of 21')).toBeVisible();
    await audit.getByRole('button', { name: 'Next' }).click();
    await expect(audit.getByText('21–21 of 21')).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(audit.getByText('21–21 of 21')).toBeVisible();
    await expect(audit.getByLabel('Audit action')).toHaveValue(
      'client.created',
    );
    await audit.getByLabel('Audit action').selectOption('invitation.revoked');
    await audit.getByRole('button', { name: 'Apply audit filters' }).click();
    await expect(
      audit.getByText('No audit events match these filters.'),
    ).toBeVisible();
    await audit.getByRole('button', { name: 'Reset audit filters' }).click();
    await expect(audit.getByText('1–20 of 22')).toBeVisible();
    for (const action of [
      'request.created',
      'request.updated',
      'request.cancelled',
    ]) {
      await db.auditEvent.create({
        data: {
          organizationId: member.organizationId,
          actorType: 'SYSTEM',
          actorId: null,
          action,
          entityType: 'REQUEST',
          entityId: member.id,
          metadata: {},
        },
      });
      await audit.getByLabel('Audit action').selectOption(action);
      await audit.getByLabel('Audit entity').selectOption('REQUEST');
      const filtered = page.waitForResponse(
        (response) =>
          response.url().includes('/audit-events?') &&
          response.url().includes(`action=${action}&entityType=REQUEST`),
      );
      await audit.getByRole('button', { name: 'Apply audit filters' }).click();
      expect((await filtered).status()).toBe(200);
      await expect(audit.getByText('1–1 of 1')).toBeVisible();
      await expect(
        audit.getByText(`Entity: REQUEST · ${member.id}`),
      ).toBeVisible();
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await db.membership.update({
      where: { id: member.id },
      data: { role: 'STAFF' },
    });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(page.getByText('Role: STAFF')).toBeVisible();
    await expect(audit).toHaveCount(0);
    expect(
      await page.evaluate(
        async (orgId) =>
          (await fetch(`/api/v1/organizations/${orgId}/audit-events`)).status,
        member.organizationId,
      ),
    ).toBe(403);
  } finally {
    await clearTestData(persistence);
    await persistence.close();
  }
});
