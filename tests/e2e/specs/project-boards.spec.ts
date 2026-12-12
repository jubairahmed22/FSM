import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as T;
}

test.describe('[VIS-014] project boards', () => {
  test('an office user builds a board and moves projects through it with the keyboard', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const user = await signUpWithOrganization(page, 'Board Room Electric');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Kara',
      lastName: 'Ban',
    });
    const kitchen = await api<{ id: string }>(page, org, '/projects', {
      name: 'Kitchen rewire',
      customerId: customer.id,
    });
    await api(page, org, '/projects', { name: 'Garage sockets', customerId: customer.id });

    await page.goto('/app/projects');
    await page.getByRole('link', { name: 'Boards' }).click();
    const form = page.getByRole('form', { name: 'New project board' });
    await form.getByLabel('Board name').fill('Install pipeline');
    await form.getByLabel('Columns').fill('Booked, On site, Invoiced');
    await form.getByRole('button', { name: 'Create board' }).click();
    await expect(page.getByRole('heading', { name: 'Install pipeline', level: 1 })).toBeVisible();
    const columns = page.getByTestId('board-column');
    await expect(columns).toHaveCount(3);

    // Add both projects to Booked.
    const add = page.getByRole('search', { name: 'Add projects' });
    await add.getByRole('button', { name: 'Find' }).click();
    await page.getByRole('button', { name: 'Add Kitchen rewire to the board' }).click();
    await expect(page.getByText('Kitchen rewire added to the board.')).toBeVisible();
    await page.getByRole('button', { name: 'Add Garage sockets to the board' }).click();
    await expect(columns.nth(0).getByTestId('board-card')).toHaveCount(2);
    await expect(columns.nth(0).getByTestId('board-card').first()).toContainText('Kitchen rewire');

    // Reorder and move without dragging.
    await page.getByRole('button', { name: 'Move Garage sockets up' }).click();
    await expect(columns.nth(0).getByTestId('board-card').first()).toContainText('Garage sockets');
    await page.getByLabel('Move Kitchen rewire to').selectOption({ label: 'On site' });
    await expect(page.getByText('Kitchen rewire moved to On site.')).toBeVisible();
    await expect(columns.nth(1)).toContainText('Kitchen rewire');
    await expect(columns.nth(0).getByTestId('board-card')).toHaveCount(1);

    // Rename a column and add one; cards stay put.
    await page.getByRole('button', { name: 'Edit board' }).click();
    const edit = page.getByRole('form', { name: 'Edit board' });
    await edit.getByLabel('Column 2 name').fill('In progress');
    await edit.getByRole('button', { name: 'Add column' }).click();
    await edit.getByLabel('Column 4 name').fill('Paid');
    await edit.getByRole('button', { name: 'Save board' }).click();
    await expect(page.getByText('Board saved.')).toBeVisible();
    await expect(columns).toHaveCount(4);
    await expect(page.getByRole('region', { name: /In progress/ })).toContainText('Kitchen rewire');

    // The move shows on the project's timeline.
    await page.getByRole('link', { name: 'Kitchen rewire' }).click();
    await expect(page).toHaveURL(`/app/projects/${kitchen.id}`);
    await expect(page.getByText('Install pipeline: Booked → On site')).toBeVisible();
  });
});
