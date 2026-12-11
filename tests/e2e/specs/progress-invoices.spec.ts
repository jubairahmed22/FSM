import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function post<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

test.describe('[FIN-008] progress invoices', () => {
  test('office bills 40% up front, then the final invoice deducts it', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Progress Builders');
    const org = user.organization.id;
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Pia',
      lastName: 'Progress',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '9 Beam St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Deck build',
      taxRate: '0',
      lines: [
        {
          itemType: 'service',
          name: 'Deck build',
          quantity: '1',
          unitPrice: '5000',
          taxTreatment: 'taxable',
        },
      ],
    });

    await page.goto(`/app/jobs/${job.id}`);
    await page.getByRole('button', { name: 'Create invoice' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create an invoice' });
    await dialog.getByLabel(/Part of the job/).check();
    await dialog.getByLabel('Percent of the job').fill('150');
    await dialog.getByRole('button', { name: 'Create draft' }).click();
    await expect(dialog.getByText('Enter a percentage above 0 and up to 100')).toBeVisible();
    await dialog.getByLabel('Percent of the job').fill('40');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Create draft' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: /Deck build \(progress 1\)/ }),
    ).toBeVisible();
    await expect(page.getByTestId('invoice-total')).toHaveText('$2,000.00');
    const progressUrl = page.url();
    const progressId = progressUrl.split('/').pop()!;
    const progress = await (
      await page.request.get(`/api/v1/invoices/${progressId}`, {
        headers: { 'x-organization-id': org },
      })
    ).json();
    await post(page, org, `/invoices/${progressId}/issue`, { version: progress.version });

    await page.goto(`/app/jobs/${job.id}`);
    await expect(page.getByTestId('linked-invoice')).toContainText('Progress');
    await page.getByRole('button', { name: 'Create invoice' }).click();
    await page
      .getByRole('dialog', { name: 'Create an invoice' })
      .getByRole('button', { name: 'Create draft' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: /· Deck build$/ })).toBeVisible();
    await expect(page.getByText(`Less progress invoice ${progress.number}`)).toBeVisible();
    await expect(page.getByTestId('invoice-total')).toHaveText('$3,000.00');
  });
});
