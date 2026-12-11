import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization } from './session';

test.describe('[ORG-005] branches', () => {
  test('an admin adds a branch with its own hours and files a new customer under it', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Two Branch Heating');
    await page.goto('/app/settings/branches');
    await expect(page.getByTestId('branch')).toHaveCount(1);
    await expect(page.getByTestId('branch').first()).toContainText('Default');

    await page.getByRole('button', { name: 'New branch' }).click();
    const dialog = page.getByRole('dialog', { name: 'New branch' });
    await dialog.getByLabel('Name').fill('North');
    await dialog.getByLabel('Address line 1').fill('1 High Street');
    await dialog.getByLabel('Town or city').fill('Leeds');
    await dialog.getByLabel('Country code').fill('gb');
    await dialog.getByLabel('This branch keeps its own hours').check();
    await dialog.getByRole('checkbox', { name: 'Saturday' }).check();
    await dialog.getByLabel('Saturday opens').fill('09:00');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Save branch' }).click();
    const north = page.getByRole('listitem', { name: 'North' });
    await expect(north).toContainText('1 High Street, Leeds');
    await expect(north).toContainText('Own working hours');

    await page.goto('/app/customers/new');
    await page.getByLabel('First name').fill('Nora');
    await page.getByLabel('Last name').fill('Northern');
    await page.getByLabel('Branch', { exact: true }).selectOption({ label: 'North' });
    await page.getByRole('button', { name: 'Create customer' }).click();
    await expect(page.getByRole('heading', { name: 'Nora Northern' })).toBeVisible();
    await expect(page.getByText('Branch: North')).toBeVisible();

    // A branch can be archived and restored; the default branch offers neither.
    await page.goto('/app/settings/branches');
    await north.getByRole('button', { name: 'Archive North' }).click();
    await expect(north).toContainText('Archived');
    await north.getByRole('button', { name: 'Restore North' }).click();
    await expect(north).not.toContainText('Archived');
  });
});
