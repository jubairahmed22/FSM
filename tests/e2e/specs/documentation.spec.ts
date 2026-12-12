import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import { png } from './images';
import { ORIGIN, signUpWithOrganization } from './session';

async function post<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

test.describe('[VIS-027] documentation dashboard', () => {
  test('figures open the rows behind them, and gaps in visit photos stand out', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const user = await signUpWithOrganization(page, 'Evidence Electrical');
    const org = user.organization.id;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Pat',
      lastName: 'Proof',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '9 Socket St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string; number: string; project: { id: string } }>(
      page,
      org,
      '/jobs',
      { customerId: customer.id, serviceLocationId: location.id, title: 'Rewire kitchen' },
    );
    const start = new Date(Date.now() + 30 * 60_000);
    const booked = await post<{ visits: { id: string }[] }>(page, org, `/jobs/${job.id}/visits`, {
      startAt: start.toISOString(),
      endAt: new Date(start.getTime() + 60 * 60_000).toISOString(),
      assigneeIds: [me.user.id],
    });
    const visit = booked.visits[0]!;
    for (const action of ['arrive', 'start_work', 'complete']) {
      await post(page, org, `/field/visits/${visit.id}/actions`, {
        operationId: randomUUID(),
        occurredAt: new Date().toISOString(),
        action,
      });
    }

    // One photo on the job's project, not tagged to the visit.
    await page.goto(`/app/projects/${job.project.id}`);
    await page
      .getByTestId('media-file-input')
      .setInputFiles([{ name: 'panel.png', mimeType: 'image/png', buffer: png() }]);
    await expect(page.getByRole('button', { name: /Open panel\.png/ }).locator('img')).toBeVisible({
      timeout: 20_000,
    });

    await page.goto('/app/insights/visits');
    await page.getByRole('link', { name: 'Documentation' }).click();
    await expect(page).toHaveURL(/\/app\/insights\/documentation$/);
    await expect(page.getByTestId('total-photos')).toContainText('1');
    await expect(page.getByTestId('total-projects')).toContainText('1');
    await expect(page.getByTestId('total-visits')).toContainText('1');
    await expect(page.getByTestId('total-without-media')).toContainText('1');
    await expect(page.getByTestId('user-row')).toContainText(user.name);
    await expect(page.getByTestId('project-row')).toContainText('Rewire kitchen');

    // The visit with no photo is one click away, with a way to add some.
    await page.getByTestId('total-without-media').click();
    await expect(page).toHaveURL(/\/documentation\/visits\?.*withoutMedia=true/);
    await expect(page.getByTestId('report-summary')).toContainText(
      '1 completed visit without photos',
    );
    await expect(page.getByTestId('report-row')).toContainText(job.number);
    await expect(page.getByRole('link', { name: 'None, add some' })).toHaveAttribute(
      'href',
      `/app/projects/${job.project.id}`,
    );

    // The photo figure opens the feed with the same dates and finds the same photo.
    await page.getByRole('link', { name: 'Back to documentation' }).click();
    await page.getByTestId('total-photos').click();
    await expect(page).toHaveURL(/\/app\/photos\?kind=photo&from=\d{4}-\d\d-\d\d&to=/);
    await expect(page.getByRole('list', { name: 'Feed' }).getByRole('listitem')).toHaveCount(1);

    // Only completed projects: nothing yet.
    await page.goto('/app/insights/documentation?projectStatus=completed');
    await expect(page.getByTestId('total-photos')).toContainText('0');
    await expect(page.getByText('Nothing documented yet')).toBeVisible();
  });
});
