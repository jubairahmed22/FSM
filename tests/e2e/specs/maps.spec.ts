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

const DAY = '2027-03-01';

test.describe('[SCH-006][VIS-014] schedule and project maps', () => {
  test('the office records positions and sees the day’s visits and projects on maps', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Pinpoint Heating');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Mara',
      lastName: 'Mapp',
    });

    // A new location gets a position from the form; an existing one gets one afterwards.
    await page.goto(`/app/customers/${customer.id}`);
    await page.getByRole('button', { name: 'Add service location' }).click();
    const form = page.getByRole('form', { name: 'Add service location' });
    await form.getByLabel('Street address').fill('10 Grid Ave');
    await form.getByLabel('City').fill('Springfield');
    await form.getByLabel('Latitude (optional)').fill('39.7817');
    await form.getByLabel('Longitude (optional)').fill('-89.6501');
    await form.getByRole('button', { name: 'Save location' }).click();
    const row = page.getByTestId('location-row').filter({ hasText: '10 Grid Ave' });
    await expect(row.getByTestId('location-coordinates')).toHaveText(
      'Map position: 39.7817, -89.6501',
    );

    const other = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '22 Unknown Rd',
      city: 'Springfield',
      countryCode: 'US',
    });
    const otherRow = page.getByTestId('location-row').filter({ hasText: '22 Unknown Rd' });
    await page.reload();
    await expect(otherRow.getByTestId('location-coordinates')).toHaveText('No map position');
    await otherRow.getByRole('button', { name: 'Set map position for 22 Unknown Rd' }).click();
    await otherRow.getByLabel('Latitude').fill('100');
    await otherRow.getByLabel('Longitude').fill('-89.6');
    await otherRow.getByRole('button', { name: 'Save position' }).click();
    await expect(otherRow.getByText(/90/)).toBeVisible();
    await otherRow.getByLabel('Latitude').fill('');
    await otherRow.getByLabel('Longitude').fill('');
    await otherRow.getByRole('button', { name: 'Save position' }).click();
    await expect(otherRow.getByTestId('location-coordinates')).toHaveText('No map position');

    const placedId = (
      (await (
        await page.request.get(`/api/v1/customers/${customer.id}`, {
          headers: { 'x-organization-id': org },
        })
      ).json()) as { locations: { id: string; line1: string }[] }
    ).locations.find((l) => l.line1 === '10 Grid Ave')!.id;
    const book = async (serviceLocationId: string, title: string, hour: number) => {
      const job = await api<{ id: string; number: string }>(page, org, '/jobs', {
        customerId: customer.id,
        serviceLocationId,
        title,
      });
      const start = new Date(`${DAY}T${hour}:00:00Z`);
      await api(page, org, `/jobs/${job.id}/visits`, {
        startAt: start.toISOString(),
        endAt: new Date(start.getTime() + 3_600_000).toISOString(),
        assigneeIds: [],
      });
      return job;
    };
    const placed = await book(placedId, 'Furnace tune-up', 15);
    await book(other.id, 'Thermostat swap', 17);

    // The day map pins the located visit; the list carries both.
    await page.goto(`/app/schedule?view=day&date=${DAY}`);
    await page.getByRole('link', { name: 'Map' }).click();
    await expect(page).toHaveURL(new RegExp(`/app/schedule/map\\?date=${DAY}`));
    await expect(page.getByTestId('map-visit-row')).toHaveCount(2);
    await expect(page.getByTestId('map-marker')).toHaveCount(1);
    await expect(page.getByText('No base map is configured')).toBeVisible();
    await expect(page.getByText('1 of 2 visits have no map position.')).toBeVisible();
    await page.getByRole('button', { name: `Show ${placed.number} · Mara Mapp` }).click();
    const selection = page.getByTestId('map-selection');
    await expect(selection).toContainText('Unassigned');
    await selection.getByRole('link', { name: `${placed.number} · Mara Mapp` }).click();
    await expect(page).toHaveURL(new RegExp(`/app/jobs/${placed.id}`));

    // The project map pins the job's project at the same place.
    await page.goto('/app/projects');
    await page.getByRole('link', { name: 'Map', exact: true }).click();
    await expect(page).toHaveURL(/\/app\/projects\/map/);
    await expect(page.getByTestId('map-project-row')).toHaveCount(2);
    await expect(page.getByTestId('map-marker')).toHaveCount(1);
    await page.getByTestId('map-marker').click();
    await expect(page.getByTestId('map-selection')).toContainText('10 Grid Ave');
  });
});
