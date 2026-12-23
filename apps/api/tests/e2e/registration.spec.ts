/// <reference lib="dom" />
import { test, expect } from '@playwright/test';
import argon2 from 'argon2';
import {
  openTestPersistence,
  clearTestData,
  ownerFixture,
} from '../support/postgres.js';

test('owner registration persists through the real UI/API on a mobile viewport', async ({
  page,
  context,
}) => {
  const { persistence } = await openTestPersistence();
  const fixture = ownerFixture('browser');
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/register');
    await page.getByRole('button', { name: 'Create owner account' }).click();
    await expect(page.getByLabel('Your name')).toBeFocused();
    await expect(page.getByText('Enter your name.')).toBeVisible();
    await page.getByLabel('Your name').fill(fixture.name);
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Work email')).toBeFocused();
    await page.getByLabel('Work email').fill(fixture.email.toUpperCase());
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Organization name')).toBeFocused();
    await page.getByLabel('Organization name').fill(fixture.organizationName);
    await page.keyboard.press('Tab');
    await expect(page.getByLabel('Password')).toBeFocused();
    await page.getByLabel('Password').fill(fixture.password);
    await page.keyboard.press('Tab');
    await expect(
      page.getByRole('button', { name: 'Create owner account' }),
    ).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(
      page.getByRole('heading', { name: 'Your workspace starts here.' }),
    ).toBeVisible();
    await expect(page.getByText('You are not signed in.')).toBeVisible();
    const user = await persistence.client.user.findUniqueOrThrow({
      where: { email: fixture.email },
      include: { memberships: { include: { organization: true } } },
    });
    expect(user.memberships).toHaveLength(1);
    expect(user.memberships[0]).toMatchObject({
      role: 'OWNER',
      status: 'ACTIVE',
      organization: { name: fixture.organizationName, timezone: 'UTC' },
    });
    expect(await argon2.verify(user.passwordHash, fixture.password)).toBe(true);
    expect(await persistence.client.user.count()).toBe(1);
    expect(await persistence.client.organization.count()).toBe(1);
    expect(await persistence.client.membership.count()).toBe(1);
    expect(await persistence.client.session.count()).toBe(0);
    expect(await context.cookies()).toHaveLength(0);
    await page.reload();
    await page.getByLabel('Your name').fill(fixture.name);
    await page.getByLabel('Work email').fill(fixture.email);
    await page.getByLabel('Organization name').fill(fixture.organizationName);
    await page.getByLabel('Password').fill(fixture.password);
    await page.getByRole('button', { name: 'Create owner account' }).click();
    await expect(page.getByRole('alert')).toContainText(
      'That email is already registered',
    );
    await expect(page.getByRole('alert')).toBeFocused();
    await expect(page.getByLabel('Password')).toHaveValue('');
    expect(await persistence.client.user.count()).toBe(1);
    expect(await persistence.client.organization.count()).toBe(1);
    expect(await persistence.client.membership.count()).toBe(1);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  } finally {
    try {
      await clearTestData(persistence);
    } finally {
      await persistence.close();
    }
  }
});
