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

test.describe('[SCH-008] recurring visits', () => {
  test('dispatcher books a weekly series, changes its upcoming visits and ends it', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Recurring Pool Care');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Rita',
      lastName: 'Repeat',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '4 Pool Ln',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Weekly pool service',
    });

    await page.goto(`/app/jobs/${job.id}`);
    await page.getByRole('button', { name: 'Repeat visits' }).click();
    const dialog = page.getByRole('dialog', { name: 'Repeat visits' });
    await dialog.getByLabel('First date').fill('2030-03-04');
    await dialog.getByLabel('Start').fill('09:00');
    await dialog.getByLabel('Minutes').fill('60');
    await dialog.getByLabel('Number of visits').fill('3');
    await dialog.getByLabel('Time zone').selectOption('America/New_York');
    await dialog.getByLabel('Visit instructions').fill('Check the chlorine');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Book visits' }).click();

    const series = page.getByTestId('visit-series');
    await expect(series).toContainText('Every week · 3 visits');
    await expect(series).toContainText('3 upcoming visits follow the series');
    const visits = page.getByTestId('job-visit');
    await expect(visits).toHaveCount(3);
    await expect(visits.first()).toContainText('Part of a series');
    await expect(visits.first()).toContainText('Check the chlorine');

    await series.getByRole('button', { name: 'Change series' }).click();
    const change = page.getByRole('dialog', { name: 'Change series' });
    await change.getByLabel('Start').fill('10:30');
    await change.getByRole('button', { name: 'Update upcoming visits' }).click();
    await expect(page.getByText('Upcoming visits updated.')).toBeVisible();
    await expect(series).toContainText('10:30 for 60 min');

    await series.getByRole('button', { name: 'End series' }).click();
    const end = page.getByRole('dialog', { name: 'End series' });
    await end.getByRole('textbox').fill('Customer moved');
    await end.getByRole('button', { name: 'End series' }).click();
    await expect(series).toContainText('Ended');
    await expect(visits.filter({ hasText: 'Cancelled: Customer moved' })).toHaveCount(3);
  });
});
