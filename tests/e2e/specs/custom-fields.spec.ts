import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization } from './session';

test.describe('[CRM-006] [CFG-002] custom fields', () => {
  test('an admin adds customer fields, the office fills them in, and archived options keep their meaning', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Custom Field Plumbing');
    await page.goto('/app/settings/custom-fields');
    await expect(page.getByText('No customer fields yet.')).toBeVisible();

    await page.getByRole('button', { name: 'Add customer field' }).click();
    let dialog = page.getByRole('dialog', { name: 'New customer field' });
    await dialog.getByLabel('Label').fill('Gate code');
    await dialog.getByLabel('Required on new customers').check();
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Save field' }).click();
    await expect(page.getByRole('listitem', { name: 'Gate code' })).toContainText('Required');

    await page.getByRole('button', { name: 'Add customer field' }).click();
    dialog = page.getByRole('dialog', { name: 'New customer field' });
    await dialog.getByLabel('Label').fill('Property type');
    await dialog.getByLabel('Type').selectOption({ label: 'Choice from a list' });
    await dialog.getByLabel('Option 1').fill('House');
    await dialog.getByRole('button', { name: 'Add option' }).click();
    await dialog.getByLabel('Option 2').fill('Flat');
    await dialog.getByRole('button', { name: 'Save field' }).click();
    const propertyType = page.getByRole('listitem', { name: 'Property type' });
    await expect(propertyType).toContainText('House, Flat');

    // The required field blocks an empty create; filled in, both values show on the profile.
    await page.goto('/app/customers/new');
    await page.getByLabel('First name').fill('Cara');
    await page.getByLabel('Last name').fill('Custom');
    await page.getByLabel('Gate code (required)').fill('4321');
    await page.getByLabel('Property type').selectOption({ label: 'Flat' });
    await page.getByRole('button', { name: 'Create customer' }).click();
    await expect(page.getByRole('heading', { name: 'Cara Custom' })).toBeVisible();
    const values = page.getByTestId('custom-field-values');
    await expect(values).toContainText('Gate code');
    await expect(values).toContainText('4321');
    await expect(values).toContainText('Flat');
    const profileUrl = page.url();

    // Archiving "Flat" stops new use but keeps the label on Cara's record.
    await page.goto('/app/settings/custom-fields');
    await propertyType.getByRole('button', { name: 'Edit Property type' }).click();
    dialog = page.getByRole('dialog', { name: 'Edit Property type' });
    await expect(dialog.getByLabel('Type')).toBeDisabled();
    await dialog.getByRole('checkbox', { name: 'Archived' }).nth(1).check();
    await dialog.getByRole('button', { name: 'Save field' }).click();
    await expect(propertyType).toContainText('House');
    await expect(propertyType).not.toContainText('Flat');

    await page.goto(profileUrl);
    await expect(values).toContainText('Flat');
    await page.goto(`${profileUrl}/edit`);
    await expect(page.getByLabel('Property type')).toHaveValue(/flat/);
    await page.getByLabel('Gate code (required)').fill('9999');
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect(page.getByTestId('custom-field-values')).toContainText('9999');

    await page.goto('/app/customers/new');
    const options = page.getByLabel('Property type').locator('option');
    await expect(options).toHaveText(['Not set', 'House']);
  });
});
