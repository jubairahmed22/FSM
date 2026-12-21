import { expect, test } from './test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization } from './session';

test.describe('[PLAT-003] office app shell', () => {
  test.beforeEach(async ({ page }) => {
    await signUpWithOrganization(page);
  });

  test('root redirects to the overview', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveURL(/\/app\/overview$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  });

  test('bare section addresses open the section instead of a dead end', async ({ page }) => {
    for (const [from, to] of [
      ['/app', /\/app\/overview$/],
      ['/app/settings', /\/app\/settings\/business$/],
      ['/app/reports', /\/app\/insights/],
    ] as const) {
      await page.goto(from);
      await expect(page).toHaveURL(to);
    }
  });

  test('on a phone a menu button opens the navigation and closes after choosing', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/app/overview');
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = page.getByRole('dialog', { name: 'Menu' });
    await expect(menu.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(menu.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await expectNoA11yViolations(page);
    await menu.getByRole('link', { name: 'Customers' }).click();
    await expect(page).toHaveURL(/\/app\/customers$/);
    await expect(menu).toBeHidden();
    // Escape closes it too.
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
  });

  test('no office page scrolls sideways on a phone', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    for (const path of [
      '/app/overview',
      '/app/requests',
      '/app/jobs',
      '/app/projects',
      '/app/photos',
      '/app/schedule',
      '/app/customers',
      '/app/quotes',
      '/app/invoices',
      '/app/showcases',
      '/app/team',
      '/app/services',
      '/app/insights',
      '/app/settings/business',
      '/app/settings/notifications',
      '/app/settings/roles',
    ]) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(width, path).toBeLessThanOrEqual(390);
    }
  });

  test('shows live API readiness from the health endpoint', async ({ page }) => {
    await page.goto('/app/overview');
    await expect(page.getByTestId('api-status')).toHaveText('Connected');
  });

  test('groups navigation by workflow and marks the current section', async ({ page }) => {
    await page.goto('/app/overview');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.getByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    // Every planned screen is now delivered, so nothing in the menu is disabled.
    await expect(nav.locator('[aria-disabled="true"]')).toHaveCount(0);
    await nav.getByRole('link', { name: 'Reports' }).click();
    await expect(page).toHaveURL(/\/app\/insights\/visits$/);
    await expect(nav.getByRole('link', { name: 'Reports' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  test('[UI-01] quick-create opens by keyboard, lists permitted actions and closes on Escape', async ({
    page,
  }) => {
    await page.goto('/app/overview');
    const button = page.getByRole('button', { name: 'New' });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    const menu = page.getByRole('list', { name: 'Create new' });
    await expect(menu.getByRole('link', { name: 'Request' })).toBeFocused();
    await expect(menu.getByRole('link', { name: 'Invite teammate' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toHaveCount(0);
    await expect(button).toBeFocused();

    await button.click();
    await menu.getByRole('link', { name: 'Customer' }).click();
    await expect(page).toHaveURL(/\/app\/customers\/new$/);
  });

  test('remembers the collapsed navigation preference', async ({ page }) => {
    await page.goto('/app/overview');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await page.getByRole('button', { name: 'Collapse navigation' }).click();
    await expect(nav).toHaveAttribute('data-collapsed', 'true');
    await page.reload();
    await expect(nav).toHaveAttribute('data-collapsed', 'true');
    await page.getByRole('button', { name: 'Expand navigation' }).click();
    await expect(nav).toHaveAttribute('data-collapsed', 'false');
  });

  test('is keyboard navigable with a skip link and visible focus', async ({ page }) => {
    await page.goto('/app/overview');
    await page.keyboard.press('Tab');
    const skip = page.getByRole('link', { name: 'Skip to content' });
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main')).toBeFocused();
  });

  test('has no automatically detectable accessibility violations', async ({ page }) => {
    await page.goto('/app/overview');
    await expect(page.getByTestId('api-status')).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('closing a dialog puts keyboard focus back where it was, and the page behind stays put', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Focus Co');
    await page.goto('/app/team');
    const opener = page.getByRole('button', { name: 'Profile of Test Owner' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Test Owner' });
    await expect(dialog).toBeVisible();
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).toBe(
      'hidden',
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe(
      'hidden',
    );
  });

  test('renders a helpful not-found page', async ({ page }) => {
    const response = await page.goto('/app/does-not-exist');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to overview' })).toBeVisible();
  });
});
