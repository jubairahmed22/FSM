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

test.describe('[JOB-007] change orders', () => {
  test('office prices extra work, which joins the job only once the customer approves', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Change Order Plumbing');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Carla',
      lastName: 'Change',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '8 Pipe St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Fix leaking tap',
      taxRate: '0',
      lines: [
        {
          itemType: 'service',
          name: 'Tap repair',
          quantity: '1',
          unitPrice: '100',
          taxTreatment: 'taxable',
        },
      ],
    });

    await page.goto(`/app/jobs/${job.id}`);
    await expect(page.getByTestId('job-total')).toContainText('$100.00');
    await page.getByRole('button', { name: 'Add change order' }).click();
    await page.getByLabel('What is the extra work?').fill('Replace corroded pipe');
    await page.getByRole('button', { name: 'Add custom line' }).click();
    await page.getByLabel('Line 1 name').fill('Copper pipe');
    await page.getByLabel('Line 1 unit price').fill('60');
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Save change order' }).click();

    const co = page.getByTestId('change-order');
    await expect(co).toContainText('CO-1 · Replace corroded pipe');
    await expect(co.getByTestId('change-order-status')).toHaveText('Waiting for approval');
    await expect(co.getByTestId('change-order-total')).toHaveText('$60.00');
    // Not billable until approved.
    await expect(page.getByTestId('job-total')).toContainText('$100.00');

    await co.getByRole('button', { name: 'Record approval' }).click();
    const dialog = page.getByRole('dialog', { name: 'Approve CO-1' });
    await dialog.getByRole('button', { name: 'Record approval' }).click();
    await expect(dialog.getByText('Enter who approved it')).toBeVisible();
    await dialog.getByLabel('Approved by').fill('Carla Change, by phone');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Record approval' }).click();

    await expect(co.getByTestId('change-order-status')).toHaveText('Approved');
    await expect(co.getByTestId('change-order-decision')).toContainText(
      'Approved by Carla Change, by phone',
    );
    await expect(page.getByTestId('job-total')).toContainText('$160.00');
    await expect(page.getByTestId('job-line')).toHaveCount(2);
    await expect(co.getByRole('button', { name: 'Record approval' })).toHaveCount(0);
  });
});
