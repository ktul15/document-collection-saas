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
    await expect(page.getByText('You are signed in.')).toBeVisible();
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
    expect(await persistence.client.session.count()).toBe(1);
    expect(
      (await context.cookies()).find((cookie) => cookie.name === 'dcs_session'),
    ).toMatchObject({
      httpOnly: true,
      secure: false,
      sameSite: 'Lax',
      path: '/',
    });
    await page.reload();
    const identity = await page.evaluate(async () => {
      const response = await fetch('/api/v1/auth/me', {
        credentials: 'include',
      });
      return {
        status: response.status,
        body: (await response.json()) as unknown,
      };
    });
    expect(identity.status).toBe(200);
    expect(identity.body).toMatchObject({ user: { email: fixture.email } });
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
    const lifecycle = await page.evaluate(
      async (credentials) => {
        async function mutate(path: string, body?: object) {
          const bootstrap = await fetch('/api/v1/auth/csrf', {
            credentials: 'include',
          });
          const { csrfToken } = (await bootstrap.json()) as {
            csrfToken: string;
          };
          return fetch(`/api/v1/auth/${path}`, {
            method: 'POST',
            credentials: 'include',
            headers: {
              'Content-Type': 'application/json',
              'X-CSRF-Token': csrfToken,
            },
            ...(body ? { body: JSON.stringify(body) } : {}),
          });
        }
        const login = await mutate('login', credentials);
        const logout = await mutate('logout');
        const me = await fetch('/api/v1/auth/me', { credentials: 'include' });
        return { login: login.status, logout: logout.status, me: me.status };
      },
      { email: fixture.email, password: fixture.password },
    );
    expect(lifecycle).toEqual({ login: 200, logout: 204, me: 401 });
    const events = await persistence.client.auditEvent.findMany({
      orderBy: { action: 'asc' },
    });
    expect(events.map((event) => event.action)).toEqual([
      'auth.login_succeeded',
      'auth.logout_succeeded',
      'auth.owner_registered',
      'auth.session_replaced',
    ]);
    for (const event of events) {
      expect(event.organizationId).toBe(user.memberships[0]!.organizationId);
      expect(event.actorId).toBe(user.id);
      expect(event.metadata).toEqual(
        event.action === 'auth.session_replaced' ? { reason: 'LOGIN' } : {},
      );
    }
    expect(
      await persistence.client.session.count({ where: { revokedAt: null } }),
    ).toBe(0);
  } finally {
    try {
      await clearTestData(persistence);
    } finally {
      await persistence.close();
    }
  }
});
