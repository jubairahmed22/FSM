import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(
  page: Page,
  organizationId: string,
  path: string,
  data: object,
  method = 'post',
) {
  const res = await page.request.fetch(`/api/v1${path}`, {
    method,
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.ok(), await res.text()).toBe(true);
  return (await res.json()) as T;
}

test.describe('[SCH-007] technician suggestions', () => {
  test('dispatcher sees ranked suggestions with reasons and confirms the assignment', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Suggest Heating');
    const org = user.organization.id;
    const members = await page.request.get('/api/v1/members', {
      headers: { 'x-organization-id': org },
    });
    const me = ((await members.json()) as { data: { id: string; version: number }[] }).data[0]!;
    await api(
      page,
      org,
      `/members/${me.id}/profile`,
      { version: me.version, skills: ['Gas safe'] },
      'patch',
    );
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Sam',
      lastName: 'Suggest',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '5 Flue St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await api<{ id: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Gas boiler repair',
      requiredSkills: ['Gas safe'],
    });
    await api(page, org, `/jobs/${job.id}/visits`, {
      startAt: '2030-03-05T15:00:00Z',
      endAt: '2030-03-05T16:00:00Z',
    });

    await page.goto(`/app/jobs/${job.id}`);
    const visit = page.getByTestId('job-visit');
    await expect(visit).toContainText('Unassigned');
    await visit.getByRole('button', { name: 'Suggest technicians' }).click();
    const dialog = page.getByRole('dialog', { name: 'Suggested technicians for visit 1' });
    const row = dialog.getByTestId('technician-suggestion').first();
    await expect(row).toContainText('Has all required skills (Gas safe)');
    await expect(row).toContainText('Nothing else booked that day');
    await expectNoA11yViolations(page);
    // Advisory: still unassigned until the dispatcher confirms.
    await expect(visit).toContainText('Unassigned');
    await row.getByRole('button', { name: /^Assign / }).click();
    await expect(page.getByText('Technician assigned.')).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(visit).not.toContainText('Unassigned');
  });
});
