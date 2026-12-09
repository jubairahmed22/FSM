import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization } from './session';

test.describe('[CAT-001..003] service catalog', () => {
  test('an owner adds a category and items, edits a price and archives an item', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Catalog Plumbing');
    await page.goto('/app/services');
    await expect(page.getByRole('heading', { level: 1, name: 'Services' })).toBeVisible();
    await expect(page.getByText('No services yet')).toBeVisible();

    await page.getByLabel('New category').fill('Heating');
    await page.getByRole('button', { name: 'Add category' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Added Heating' })).toBeVisible();

    await page.getByRole('link', { name: 'New item' }).click();
    await page.getByLabel('Name').fill('Boiler service');
    await page.getByLabel('Category').selectOption({ label: 'Heating' });
    await page.getByLabel('Unit price (USD)').fill('89.5');
    await page.getByLabel('Internal cost (USD)').fill('30');
    await page.getByLabel('Default duration (minutes)').fill('60');
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page).toHaveURL(/\/app\/services$/);

    await page.getByRole('link', { name: 'New item' }).click();
    await page.getByRole('radio', { name: /Product \/ material/ }).check();
    await page.getByLabel('Name').fill('Copper pipe');
    await page.getByLabel('Unit', { exact: true }).fill('m');
    await page.getByLabel('Unit price (USD)').fill('1.2e3');
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page.getByText('Enter an amount like 12.50')).toBeVisible();
    await page.getByLabel('Unit price (USD)').fill('4.125');
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page).toHaveURL(/\/app\/services$/);

    const rows = page.getByTestId('catalog-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.filter({ hasText: 'Boiler service' })).toContainText('$89.50');
    await expect(rows.filter({ hasText: 'Copper pipe' })).toContainText('$4.125');
    await expectNoA11yViolations(page);

    await rows.filter({ hasText: 'Copper pipe' }).getByRole('link').click();
    await page.getByRole('button', { name: 'Archive item' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive' }).click();
    await expect(page.getByRole('button', { name: 'Restore item' })).toBeVisible();
    await page.goto('/app/services');
    await expect(page.getByTestId('catalog-row')).toHaveCount(1);
  });
});
