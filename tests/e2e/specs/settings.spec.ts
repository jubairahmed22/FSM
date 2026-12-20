import { expect, test } from './test';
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
    await page.getByLabel('City', { exact: true }).fill('Springfield');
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
    // Screens now write dates and times as chosen, e.g. "2026-03-14 15:30".
    await expect(latest).toContainText(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    await expect(page.getByTestId('audit-row').last()).toContainText('Created the organization');
    await expectNoA11yViolations(page);
  });

  test('closing before opening is reported on the field', async ({ page }) => {
    await signUpWithOrganization(page);
    await page.goto('/app/settings/business');
    // A value typed before hydration is reset by React, so wait for the page to settle.
    await page.waitForLoadState('networkidle');
    await page.getByLabel('Monday closes').fill('07:00');
    await expect(page.getByLabel('Monday closes')).toHaveValue('07:00');
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Closing time must be after opening time')).toBeVisible();
    await expect(page.getByLabel('Monday closes')).toHaveAttribute('aria-invalid', 'true');
  });

  test('[ORG-004][CFG-001] an owner sets prefixes, footer and a logo and sees the preview', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Brand Plumbing');
    await page.goto('/app/settings/business');
    const preview = page.getByTestId('document-preview');
    await expect(preview).toContainText('Brand Plumbing');
    await expect(page.getByTestId('preview-number')).toHaveText('INV-0001');

    await page.getByLabel('Invoices prefix').fill('BP-');
    await expect(page.getByTestId('preview-number')).toHaveText('BP-0001');
    await page.getByLabel('Document footer').fill('Thanks for choosing Brand Plumbing.');
    await expect(preview).toContainText('Thanks for choosing Brand Plumbing.');

    // 1×1 PNG.
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    await page.getByLabel('Upload logo').setInputFiles({
      name: 'logo.png',
      mimeType: 'image/png',
      buffer: png,
    });
    await expect(page.getByRole('status').filter({ hasText: 'Logo updated' })).toBeVisible();
    await expect(page.getByRole('img', { name: 'Current logo' })).toBeVisible();

    await page.getByLabel('Replace logo').setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('hello'),
    });
    await expect(page.getByText('Choose a PNG, JPEG or WebP image.')).toBeVisible();

    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved at/ })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Invoices prefix')).toHaveValue('BP-');
    await expect(page.getByRole('img', { name: 'Current logo' })).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();
    await expect(page.getByText('No logo')).toBeVisible();
  });

  test('unsaved changes are flagged next to a save button that stays in reach, and can be discarded', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Sticky Plumbing');
    await page.goto('/app/settings/business');
    const status = page.getByRole('status').filter({ hasText: /unsaved|Saved at/ });
    await expect(status).toHaveCount(0);
    const name = page.getByLabel('Business name');
    await name.fill('Sticky Plumbing & Heating');
    await expect(page.getByText('You have unsaved changes.')).toBeVisible();
    // The save button is on screen without scrolling to the end of the form.
    await expect(page.getByRole('button', { name: 'Save settings' })).toBeInViewport();
    await page.getByRole('button', { name: 'Discard changes' }).click();
    await expect(name).toHaveValue('Sticky Plumbing');
    await expect(page.getByText('You have unsaved changes.')).toHaveCount(0);
    await name.fill('Sticky Plumbing Co');
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText(/^Saved at/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Discard changes' })).toHaveCount(0);
  });
});
