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

async function get<T>(page: Page, organizationId: string, path: string) {
  const res = await page.request.get(`/api/v1${path}`, {
    headers: { 'x-organization-id': organizationId },
  });
  expect(res.status(), await res.text()).toBe(200);
  return (await res.json()) as T;
}

test.describe('[VIS-031] project billing from the shared ledger', () => {
  test('the job project shows the job’s invoices and payments; a standalone one has none', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Ledger Roofing');
    const org = user.organization.id;
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Lena',
      lastName: 'Ledger',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '4 Slate Rd',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Roof repair',
      taxRate: '0',
      lines: [
        {
          itemType: 'service',
          name: 'Roof repair',
          quantity: '1',
          unitPrice: '1000',
          taxTreatment: 'taxable',
        },
      ],
    });
    const projects = await get<{ data: { id: string }[] }>(page, org, `/projects?jobId=${job.id}`);
    const projectId = projects.data[0]!.id;

    await page.goto(`/app/projects/${projectId}`);
    const billing = page.getByTestId('project-billing');
    await expect(billing.getByTestId('billing-job-value')).toContainText('$1,000.00');
    await expect(billing.getByTestId('billing-left')).toContainText('$1,000.00');
    await expect(page.getByText('No invoices yet')).toBeVisible();

    // Bill 40% and take part of it; the project reads the same invoice and payment.
    const invoice = await post<{ id: string; version: number }>(
      page,
      org,
      `/jobs/${job.id}/invoices`,
      { progress: { type: 'percent', percent: '40' } },
    );
    await post(page, org, `/invoices/${invoice.id}/issue`, { version: invoice.version });
    await post(page, org, `/invoices/${invoice.id}/payments`, {
      amount: '150',
      method: 'cash',
      receivedOn: new Date().toISOString().slice(0, 10),
      idempotencyKey: crypto.randomUUID(),
    });

    await page.reload();
    await expect(billing.getByTestId('billing-invoiced')).toContainText('$400.00');
    await expect(billing.getByTestId('billing-paid')).toContainText('$150.00');
    await expect(billing.getByTestId('billing-outstanding')).toContainText('$250.00');
    await expect(billing.getByTestId('billing-left')).toContainText('$600.00');
    await expect(page.getByTestId('linked-invoice')).toHaveCount(1);
    await expectNoA11yViolations(page);
    await page.getByRole('link', { name: `Bill from job ${job.number}` }).click();
    await expect(page).toHaveURL(new RegExp(`/app/jobs/${job.id}$`));

    const standalone = await post<{ id: string }>(page, org, '/projects', {
      name: 'Gutter inspection',
      customerId: customer.id,
    });
    await page.goto(`/app/projects/${standalone.id}`);
    await expect(page.getByText(/This project has no job/)).toBeVisible();
    await expect(page.getByTestId('project-billing')).toHaveCount(0);
  });
});
