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

test.describe('[VIS-014] project groups and views', () => {
  test('an office user groups projects and arranges the directory by group and status', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const user = await signUpWithOrganization(page, 'Grouping Builders');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Gwen',
      lastName: 'Phase',
    });
    const blockA = await api<{ id: string }>(page, org, '/projects', {
      name: 'Block A fit-out',
      customerId: customer.id,
    });
    await api(page, org, '/projects', { name: 'Garden wall', customerId: customer.id });

    await page.goto('/app/projects');
    await page.getByRole('link', { name: 'Groups' }).click();
    await expect(page).toHaveURL('/app/projects/groups');
    const form = page.getByRole('form', { name: 'New project group' });
    await form.getByLabel('Group name').fill('Riverside development');
    await form.getByLabel('Description (optional)').fill('All blocks on the river site');
    await form.getByRole('button', { name: 'Create group' }).click();
    await expect(page.getByText('Group “Riverside development” created.')).toBeVisible();
    const card = page.getByTestId('project-group').filter({ hasText: 'Riverside development' });
    await expect(card).toContainText('0 projects');

    // Add a project to the group from its page.
    await page.goto(`/app/projects/${blockA.id}`);
    await page.getByLabel('Add to group').selectOption({ label: 'Riverside development' });
    await page.getByRole('button', { name: 'Add', exact: true }).last().click();
    const chips = page.getByTestId('project-groups');
    await expect(chips).toContainText('Riverside development');
    await chips.getByRole('link', { name: 'Riverside development' }).click();
    await expect(page.getByTestId('group-filter')).toContainText('Riverside development');
    await expect(page.getByTestId('project-card')).toHaveCount(1);

    // Arrange the whole directory by group, then by status.
    await page.getByRole('link', { name: 'Clear filters' }).click();
    await expect(page.getByTestId('group-filter')).toHaveCount(0);
    await page
      .getByRole('navigation', { name: 'Arrange projects' })
      .getByRole('link', { name: 'By group' })
      .click();
    const columns = page.getByTestId('project-column');
    await expect(columns).toHaveCount(2);
    await expect(columns.nth(0)).toContainText('Riverside development');
    await expect(columns.nth(0)).toContainText('Block A fit-out');
    await expect(columns.nth(1)).toContainText('Not in a group');
    await expect(columns.nth(1)).toContainText('Garden wall');
    await page
      .getByRole('navigation', { name: 'Arrange projects' })
      .getByRole('link', { name: 'By status' })
      .click();
    await expect(page.getByRole('region', { name: /Active/ })).toContainText('2');

    // Rename and archive the group; it moves to the archived tab and keeps its project.
    await page.goto('/app/projects/groups');
    await card.getByRole('button', { name: 'Edit' }).click();
    await page.getByLabel('Group name', { exact: true }).last().fill('Riverside phase 1');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Group saved.')).toBeVisible();
    const renamed = page.getByTestId('project-group').filter({ hasText: 'Riverside phase 1' });
    await expect(renamed).toContainText('1 project');
    await renamed.getByRole('button', { name: 'Archive' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Archive group' }).click();
    await expect(page.getByText('Group archived.')).toBeVisible();
    await page.getByRole('link', { name: 'Archived', exact: true }).click();
    await expect(page.getByTestId('project-group')).toContainText('Riverside phase 1');
  });
});
