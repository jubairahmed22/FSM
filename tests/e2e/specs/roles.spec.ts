import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization } from './session';

test.describe('[PRD 5.2] roles and permissions', () => {
  test('an owner reads the matrix, creates a custom role, edits it and deletes it', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Roles Roofing');
    await page.goto('/app/settings/roles');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Roles and permissions' }),
    ).toBeVisible();
    const owner = page
      .getByTestId('role')
      .filter({ has: page.getByRole('heading', { name: 'Owner' }) });
    await expect(owner).toContainText('The Owner role always has every permission.');
    await expect(page.getByRole('table')).toContainText('Refund payments');
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'New role' }).click();
    const dialog = page.getByRole('dialog', { name: 'New role' });
    await dialog.getByLabel('Name').fill('Estimator');
    await dialog.getByLabel('Description (optional)').fill('Prices work');
    await dialog.getByRole('checkbox', { name: 'View all customers' }).check();
    await dialog.getByRole('checkbox', { name: 'View quotes' }).check();
    await dialog.getByRole('checkbox', { name: 'Create and edit draft quotes' }).check();
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Create role' }).click();
    await expect(page.getByText('Estimator saved.')).toBeVisible();

    const estimator = page.getByRole('listitem', { name: 'Estimator' });
    await expect(estimator).toContainText('3 of');
    await expect(estimator).toContainText('0 members');

    await estimator.getByRole('button', { name: 'Edit Estimator' }).click();
    const edit = page.getByRole('dialog', { name: 'Edit Estimator' });
    await edit.getByRole('checkbox', { name: 'Send quotes to customers' }).check();
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(estimator).toContainText('4 of');

    await estimator.getByRole('button', { name: 'Delete Estimator' }).click();
    await page.getByRole('button', { name: 'Delete role' }).click();
    await expect(page.getByText('Estimator deleted.')).toBeVisible();
    await expect(page.getByRole('listitem', { name: 'Estimator' })).toHaveCount(0);

    await page.goto('/app/settings/audit');
    await expect(page.getByText('Role created').first()).toBeVisible();
    await expect(page.getByText('Role deleted').first()).toBeVisible();
  });
});
