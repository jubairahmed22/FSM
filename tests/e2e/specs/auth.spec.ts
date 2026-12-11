import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUp, signUpWithOrganization, uniqueSuffix } from './session';

test.describe('[ORG-001][PLAT-007] sign-up, onboarding and sign-in', () => {
  test('signed-out visitors are sent to sign-in and returned afterwards', async ({ page }) => {
    const user = await signUpWithOrganization(page);
    await page.context().clearCookies();

    await page.goto('/app/overview');
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fapp%2Foverview$/);
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill(user.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/app\/overview$/);
    await expect(page.getByTestId('org-switcher')).toHaveValue(user.organization.id);
  });

  test('[PRD 11.1] pages are never framed and refuse cross-site API writes', async ({ page }) => {
    const res = await page.goto('/sign-in');
    const headers = res!.headers();
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['content-security-policy']).toContain("object-src 'none'");
    // A write that claims another site's origin is refused before it reaches any route.
    const forged = await page.request.post('/api/v1/organizations', {
      headers: { Origin: 'https://attacker.example' },
      data: { name: 'Forged' },
    });
    expect(forged.status()).toBe(403);
    expect((await forged.json()).code).toBe('cross_site_request');
  });

  test('rejects a wrong password with a clear message', async ({ page }) => {
    const user = await signUp(page);
    await page.context().clearCookies();
    await page.goto('/sign-in');
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill('not-the-right-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'do not match' })).toBeVisible();
  });

  test('a new user creates an account, then a workspace, and lands in it', async ({ page }) => {
    await page.goto('/sign-up');
    await expectNoA11yViolations(page);
    await page.getByLabel('Your name').fill('Riley Owner');
    await page.getByLabel('Email').fill(`riley-${uniqueSuffix()}@e2e.fsm.test`);
    await page.getByLabel('Password').fill('a-long-enough-password');
    await page.getByRole('button', { name: 'Create account' }).click();

    // No workspace yet: the office redirects to onboarding.
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByRole('heading', { name: 'Set up your workspace, Riley' })).toBeVisible();
    await expectNoA11yViolations(page);

    const name = `Riley HVAC ${uniqueSuffix()}`;
    await page.getByLabel('Business name').fill(name);
    await expect(page.getByLabel('Workspace address')).toHaveValue(/^riley-hvac-/);
    await page.getByLabel('Legal name').fill(`${name} LLC`);
    await page.getByRole('button', { name: 'Create workspace' }).click();

    await expect(page).toHaveURL(/\/app\/overview$/);
    await expect(page.getByTestId('org-switcher').locator('option:checked')).toHaveText(name);
    await expect(page.getByTestId('user-name')).toHaveText('Riley Owner');
  });

  test('a taken workspace address is reported on the field', async ({ page }) => {
    const owner = await signUpWithOrganization(page);
    const taken = await page.request.get('/api/v1/organizations/current', {
      headers: { 'x-organization-id': owner.organization.id },
    });
    const { slug } = (await taken.json()) as { slug: string };

    await page.goto('/onboarding');
    await page.getByLabel('Business name').fill('Duplicate Co');
    await page.getByLabel('Legal name').fill('Duplicate Co LLC');
    await page.getByLabel('Workspace address').fill(slug);
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(page.getByText('That address is already taken')).toBeVisible();
    await expect(page.getByLabel('Workspace address')).toHaveAttribute('aria-invalid', 'true');
  });

  test('sign-out ends the session', async ({ page }) => {
    await signUpWithOrganization(page);
    await page.goto('/app/overview');
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page).toHaveURL(/\/sign-in$/);
    await page.goto('/app/overview');
    await expect(page).toHaveURL(/\/sign-in/);
  });
});
