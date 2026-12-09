import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization } from './session';

test.describe('[ORG-002][CFG-001][PLAT-008] business settings and audit log', () => {
  test('an owner changes hours and formats, sees them persist and in the audit log', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Settings Electric');
    await page.goto('/app/settings/business');
    await expect(page.getByRole('heading', { level: 1, name: 'Business settings' })).toBeVisible();
    await expectNoA11yViolations(page);

    // Default week: Monday–Friday.
    await expect(page.getByRole('checkbox', { name: 'Open on Saturday' })).not.toBeChecked();
    await page.getByRole('checkbox', { name: 'Open on Saturday' }).check();
    await page.getByLabel('Saturday opens').fill('09:00');
    await page.getByLabel('Saturday closes').fill('13:00');

    await page.getByLabel('Billing email').fill('billing@settings.test');
    await page.getByLabel('Address line 1').fill('1 Main St');
    await page.getByLabel('City').fill('Springfield');
    await page.getByLabel('Time format').selectOption('24h');
    await page.getByLabel('Date format').selectOption('ymd');
    await expect(page.getByTestId('format-preview')).toContainText('2026-03-14');
    await expect(page.getByTestId('format-preview')).toContainText('$1,234.50');

    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved at/ })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('checkbox', { name: 'Open on Saturday' })).toBeChecked();
    await expect(page.getByLabel('Saturday closes')).toHaveValue('13:00');
    await expect(page.getByLabel('Billing email')).toHaveValue('billing@settings.test');

    await page
      .getByRole('navigation', { name: 'Settings' })
      .getByRole('link', { name: 'Audit log' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Audit log' })).toBeVisible();
    const latest = page.getByTestId('audit-row').first();
    await expect(latest).toContainText('Changed business settings');
    await expect(latest).toContainText('businessHours');
    await expect(page.getByTestId('audit-row').last()).toContainText('Created the organization');
    await expectNoA11yViolations(page);
  });

  test('closing before opening is reported on the field', async ({ page }) => {
    await signUpWithOrganization(page);
    await page.goto('/app/settings/business');
    await page.getByLabel('Monday closes').fill('07:00');
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Closing time must be after opening time')).toBeVisible();
    await expect(page.getByLabel('Monday closes')).toHaveAttribute('aria-invalid', 'true');
  });
});
