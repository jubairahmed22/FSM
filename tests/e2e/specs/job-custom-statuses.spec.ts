import { expect, test, type Page } from '@playwright/test';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as T;
}

test.describe('[CFG-002] custom job statuses', () => {
  test('an owner adds a stage under On hold and the office tracks a held job with it', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Valve Plumbing');
    const org = user.organization.id;

    await page.goto('/app/settings/job-statuses');
    const onHold = page.getByRole('region', { name: 'On hold' });
    await expect(async () => {
      await onHold.getByLabel('New custom status').fill('Waiting for parts');
      await onHold.getByRole('button', { name: 'Add to On hold' }).click();
      await expect(onHold.getByTestId('job-custom-status')).toHaveCount(1, { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    await expect(onHold.getByTestId('job-custom-status')).toContainText('Waiting for parts');

    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Hal',
      lastName: 'Held',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '4 Valve St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string; number: string; version: number }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Replace water heater',
    });
    await api(page, org, `/jobs/${job.id}/status`, {
      action: 'hold',
      reason: 'Heater on back order',
      version: job.version,
    });

    await page.goto(`/app/jobs/${job.id}`);
    const stage = page.getByLabel('Stage');
    await expect(stage).toHaveValue('');
    await stage.selectOption({ label: 'Waiting for parts' });
    await expect(page.getByText('Now “Waiting for parts”.')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Stage')).toHaveValue(/[0-9a-f-]{36}/);

    // The list filters by stage within the fixed statuses.
    await page.goto('/app/jobs');
    await page.getByLabel('Stage').selectOption({ label: 'Waiting for parts (On hold)' });
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page).toHaveURL(/stage=/);
    const row = page.getByRole('row').filter({ hasText: job.number });
    await expect(row.getByTestId('job-row-custom-status')).toHaveText('Waiting for parts');

    // Resuming moves the fixed status, which clears the stage.
    await page.goto(`/app/jobs/${job.id}`);
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByTestId('job-status')).toContainText('Ready to schedule');
    await expect(page.getByLabel('Stage')).toHaveCount(0);
  });
});
