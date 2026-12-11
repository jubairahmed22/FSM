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

test.describe('[CAT-005] price books', () => {
  test('a segment price book sets the quote price and the line records it', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Price Book Plumbing');
    const org = user.organization.id;
    await api(page, org, '/catalog/items', {
      itemType: 'service',
      name: 'Boiler service',
      unitPrice: '150',
      taxTreatment: 'taxable',
    });
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'business',
      companyName: 'Trade Co',
      tags: ['Commercial'],
    });
    await api(page, org, `/customers/${customer.id}/locations`, {
      line1: '9 Trade Way',
      city: 'Springfield',
      countryCode: 'US',
    });

    await page.goto('/app/services');
    await page.getByRole('link', { name: 'Price books' }).click();
    await page.getByRole('button', { name: 'New price book' }).click();
    const dialog = page.getByRole('dialog', { name: 'New price book' });
    await dialog.getByLabel('Name').fill('Trade prices');
    await dialog.getByLabel('Customer tag').fill('Commercial');
    await dialog.getByLabel('Boiler service price').fill('120');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Save price book' }).click();
    const book = page.getByTestId('price-book');
    await expect(book).toContainText('Customers tagged “Commercial”, at any date');
    await expect(book).toContainText('Boiler service: $120.00');

    await page.goto(`/app/quotes/new?customerId=${customer.id}`);
    await expect(page.getByTestId('price-books-note')).toContainText('Trade prices');
    await page.getByLabel('Service location').selectOption({ label: '9 Trade Way, Springfield' });
    await page.getByLabel('Title').fill('Annual service');
    await page.getByLabel('Add from services').selectOption({ label: 'Boiler service · $120.00' });
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByRole('button', { name: 'Create quote' }).click();
    await expect(page.getByTestId('quote-line')).toContainText('price book: Trade prices');
    await expect(page.getByTestId('quote-line')).toContainText('$120.00');
  });
});
