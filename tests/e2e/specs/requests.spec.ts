import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function createCustomer(page: Page, organizationId: string) {
  const res = await page.request.post('/api/v1/customers', {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data: { customerType: 'individual', firstName: 'Rita', lastName: 'Requester' },
  });
  expect(res.status(), await res.text()).toBe(201);
  const customer = (await res.json()) as { id: string };
  const location = await page.request.post(`/api/v1/customers/${customer.id}/locations`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data: { line1: '9 Elm St', city: 'Springfield', countryCode: 'US' },
  });
  expect(location.status()).toBe(201);
  return customer;
}

test.describe('[REQ-001][REQ-002] requests', () => {
  test('log a request for a customer, assign it and move it through its lifecycle', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Request Heating');
    await createCustomer(page, user.organization.id);

    await page.goto('/app/requests');
    await expect(page.getByText('No open requests')).toBeVisible();
    await page.getByRole('link', { name: 'New request' }).click();

    const customer = page.getByRole('combobox', { name: 'Customer' });
    await customer.fill('Rita');
    await page.getByRole('option', { name: /Rita Requester/ }).click();
    await expect(customer).toHaveValue('Rita Requester');
    await page.getByLabel('Service location').selectOption({ label: '9 Elm St, Springfield' });
    await page.getByLabel('What do they need?').fill('No hot water');
    await page.getByLabel('Details').fill('Boiler shows error E119.');
    await page.getByLabel('Preferred time').selectOption('morning');
    await page.getByLabel('Assigned to').selectOption({ label: 'Test Owner' });
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Create request' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('REQ-0001 · No hot water');
    await expect(page.getByTestId('request-status')).toContainText('New');
    await expect(page.getByTestId('request-assignee')).toHaveText('Test Owner');
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Mark contacted' }).click();
    await expect(page.getByTestId('request-status')).toContainText('Contacted');
    // Quoted and converted are not offered by hand (C-5).
    await expect(page.getByRole('button', { name: /quoted|convert/i })).toHaveCount(0);

    await page.getByRole('button', { name: 'Decline' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason').fill('Outside service area');
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByTestId('request-status')).toContainText('Declined');

    await page.getByRole('button', { name: 'Reopen' }).click();
    await page.getByRole('dialog').getByLabel('Reason').fill('Customer moved closer');
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByTestId('request-status')).toContainText('New');

    await page.getByRole('link', { name: 'Requests', exact: true }).first().click();
    await expect(page.getByTestId('request-counts')).toHaveText('1 open · 0 unassigned');
    await expect(page.getByTestId('request-row')).toContainText('REQ-0001');

    await page.getByTestId('request-row').getByRole('link', { name: 'Rita Requester' }).click();
    const sections = page.getByRole('navigation', { name: 'Customer sections' });
    await sections.getByRole('link', { name: 'Requests' }).click();
    await expect(page.getByRole('link', { name: 'REQ-0001 · No hot water' })).toBeVisible();
    await sections.getByRole('link', { name: 'Activity' }).click();
    await expect(page.getByText('Reopened a request')).toBeVisible();
  });
});
