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

const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

test.describe('[JOB-008] equipment', () => {
  test('office adds equipment at a location, links it to a job and records service in its history', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Equipment Heating');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Evan',
      lastName: 'Equipment',
    });
    await api(page, org, `/customers/${customer.id}/locations`, {
      line1: '12 Furnace Rd',
      city: 'Springfield',
      countryCode: 'US',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      name: 'Lake house',
      line1: '3 Shore Dr',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Annual furnace service',
    });

    await page.goto(`/app/customers/${customer.id}?tab=equipment`);
    await expect(page.getByText('No equipment yet')).toBeVisible();
    await page.getByRole('link', { name: 'Add equipment' }).click();
    await page.getByLabel('Service location').selectOption(location.id);
    await page.getByLabel('Name', { exact: true }).fill('Basement furnace');
    await page.getByLabel('Manufacturer (optional)').fill('Warmco');
    await page.getByLabel('Model (optional)').fill('WF-90');
    await page.getByLabel('Serial number (optional)').fill('SN-778');
    await page.getByLabel('Installed on (optional)').fill(inDays(-700));
    await page.getByLabel('Warranty ends on (optional)').fill(inDays(400));
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Add equipment' }).click();
    await expect(page.getByRole('heading', { name: 'Basement furnace' })).toBeVisible();
    await expect(page.getByTestId('asset-warranty')).toContainText('Under warranty');
    await expect(page.getByText('Lake house, 3 Shore Dr, Springfield')).toBeVisible();

    await page.goto(`/app/jobs/${job.id}`);
    await page.getByRole('button', { name: 'Choose equipment' }).click();
    await page.getByRole('checkbox', { name: /Basement furnace/ }).check();
    await page.getByRole('button', { name: 'Save equipment' }).click();
    await expect(page.getByTestId('job-equipment')).toContainText('Basement furnace');

    await page.getByTestId('job-equipment').getByRole('link', { name: 'Basement furnace' }).click();
    await expect(page.getByTestId('asset-history-entry')).toHaveCount(1);
    await page.getByLabel('What was done').selectOption('maintenance');
    await page.getByLabel('On job (optional)').selectOption({ label: job.number });
    await page.getByLabel('Details').fill('Cleaned burners, replaced filter');
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Record service' }).click();
    await expect(page.getByTestId('asset-history-entry')).toHaveCount(2);
    await expect(page.getByTestId('asset-history-entry').first()).toContainText(
      'Cleaned burners, replaced filter',
    );
    await expect(page.getByTestId('asset-history-entry').nth(1)).toContainText(job.number);

    await page.goto(`/app/customers/${customer.id}?tab=equipment`);
    await expect(page.getByTestId('asset-row')).toContainText('Basement furnace');
    await expect(page.getByTestId('asset-row')).toContainText('Warmco WF-90');
  });
});
