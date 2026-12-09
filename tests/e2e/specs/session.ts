import { expect, type Page } from '@playwright/test';

export const ORIGIN = 'http://localhost:3000';

export function uniqueSuffix() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/** Signs up a fresh user through the web origin; the session cookie lands in the page's context. */
export async function signUp(page: Page, name = 'Test Owner') {
  const email = `owner-${uniqueSuffix()}@e2e.fsm.test`;
  const password = 'correct-horse-battery';
  const res = await page.request.post('/api/auth/sign-up/email', {
    headers: { origin: ORIGIN },
    data: { name, email, password },
  });
  expect(res.status(), await res.text()).toBe(200);
  return { email, password, name };
}

/** Signs up and provisions an organization so office pages render. */
export async function signUpWithOrganization(page: Page, displayName = 'E2E Plumbing') {
  const user = await signUp(page);
  const slug = `e2e-${uniqueSuffix()}`;
  const res = await page.request.post('/api/v1/organizations', {
    headers: { origin: ORIGIN },
    data: {
      name: `${displayName} LLC`,
      displayName,
      slug,
      countryCode: 'US',
      defaultCurrency: 'USD',
      timezone: 'America/Chicago',
      locale: 'en-US',
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return { ...user, organization: (await res.json()) as { id: string; displayName: string } };
}
