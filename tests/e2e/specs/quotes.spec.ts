import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as T;
}

test.describe('[QUO-001][QUO-002][REQ-003] quotes', () => {
  test('quote a request with catalog and custom lines, edit the draft and void it', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Quote Heating');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Quincy',
      lastName: 'Customer',
    });
    await api(page, org, `/customers/${customer.id}/locations`, {
      line1: '12 Oak Ave',
      city: 'Springfield',
      countryCode: 'US',
    });
    await api(page, org, '/catalog/items', {
      itemType: 'service',
      name: 'Boiler service',
      unitPrice: '150',
      taxTreatment: 'taxable',
    });
    const request = await api<{ id: string }>(page, org, '/requests', {
      customerId: customer.id,
      title: 'Annual boiler check',
      source: 'phone',
    });

    await page.goto(`/app/requests/${request.id}`);
    await page.getByRole('link', { name: 'Create quote' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New quote');
    await expect(page.getByLabel('Title')).toHaveValue('Annual boiler check');
    await page.getByLabel('Service location').selectOption({ label: '12 Oak Ave, Springfield' });
    await page.getByLabel('Tax rate (%)').fill('10');

    await page.getByLabel('Add from services').selectOption({ label: 'Boiler service · $150.00' });
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByRole('button', { name: 'Add custom line' }).click();
    await page.getByLabel('Line 2 name').fill('Loyalty discount');
    await page.getByLabel('Line 2 type').selectOption('discount');
    await page.getByLabel('Line 2 unit price').fill('15');
    // Live preview uses the same calculation as the server (QUO-002).
    await expect(page.getByTestId('quote-total')).toHaveText('$148.50');
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Create quote' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Q-0001 · Annual boiler check',
    );
    await expect(page.getByTestId('quote-status')).toContainText('Draft');
    await expect(page.getByTestId('quote-total')).toHaveText('$148.50');
    await expect(page.getByTestId('quote-line')).toHaveCount(2);
    await expectNoA11yViolations(page);

    // The request moved to quoted and lists the quote (REQ-003).
    await page.getByRole('link', { name: 'REQ-0001' }).click();
    await expect(page.getByTestId('request-status')).toContainText('Quoted');
    await expect(page.getByTestId('linked-quote')).toContainText('Q-0001');
    await page.getByTestId('linked-quote').getByRole('link').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Q-0001 · Annual boiler check',
    );

    await page.getByRole('link', { name: 'Edit' }).click();
    await page.getByLabel('Line 1 quantity').fill('2');
    await page.getByRole('button', { name: 'Move line 2 up' }).click();
    await expect(page.getByLabel('Line 1 name')).toHaveValue('Loyalty discount');
    await expect(page.getByTestId('quote-total')).toHaveText('$313.50');
    await page.getByRole('button', { name: 'Save quote' }).click();
    await expect(page.getByTestId('quote-total')).toHaveText('$313.50');
    await expect(page.getByTestId('quote-line').first()).toContainText('Loyalty discount');

    await page.getByRole('button', { name: 'Void quote' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason').fill('Customer chose another option');
    await dialog.getByRole('button', { name: 'Void quote' }).click();
    await expect(page.getByTestId('quote-status')).toContainText('Voided');
    await expect(page.getByText('Customer chose another option')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);

    await page.getByRole('link', { name: 'Quotes', exact: true }).first().click();
    await expect(page.getByText('No open quotes')).toBeVisible();
    await page.getByRole('link', { name: 'Voided' }).click();
    await expect(page.getByTestId('quote-row')).toContainText('Q-0001');
  });
});
