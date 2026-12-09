import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUp } from './session';

test.describe('[PLAT-003] technician workspace (mobile)', () => {
  test.beforeEach(async ({ page }) => {
    await signUp(page, 'Field Tech');
  });

  test('opens to Today with bottom navigation and large touch targets', async ({ page }) => {
    await page.goto('/field/today');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Field' });
    const today = nav.getByRole('link', { name: 'Today' });
    await expect(today).toHaveAttribute('aria-current', 'page');
    const box = await today.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    await expect(nav.getByRole('link', { name: /Jobs/ })).toHaveAttribute('aria-disabled', 'true');
  });

  test('has no automatically detectable accessibility violations', async ({ page }) => {
    await page.goto('/field/today');
    await expectNoA11yViolations(page);
  });
});
