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

/** Monday 1 March 2027; the test organization is in America/Chicago (UTC−6 in March). */
const MONDAY = '2027-03-01';

test.describe('[SCH-001][SCH-002][SCH-003][SCH-004][SCH-005][TEAM-001][TEAM-002] schedule', () => {
  test('dispatch board: book from the queue, see the conflict, override it, add and cancel time off', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Rota Heating');
    const org = user.organization.id;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Casey',
      lastName: 'Calendar',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '7 Clock Ln',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = (title: string) =>
      api<{ id: string; number: string }>(page, org, '/jobs', {
        customerId: customer.id,
        serviceLocationId: location.id,
        title,
      });
    const booked = await job('Annual service');
    await api(page, org, `/jobs/${booked.id}/visits`, {
      startAt: `${MONDAY}T15:00:00Z`,
      endAt: `${MONDAY}T17:00:00Z`,
      assigneeIds: [me.user.id],
    });
    const waiting = await job('Thermostat swap');

    await page.goto(`/app/schedule?view=week&date=${MONDAY}`);
    await expect(
      page.getByRole('heading', { name: /Week of Monday, March 1, 2027/ }),
    ).toBeVisible();
    const mondayCell = page.getByRole('cell', { name: 'Test Owner, Monday, March 1, 2027' });
    await expect(mondayCell.getByTestId('schedule-visit')).toContainText('Annual service');
    await expect(mondayCell).toContainText('8:00 AM–5:00 PM');
    await expect(
      page.getByRole('cell', { name: 'Test Owner, Saturday, March 6, 2027' }),
    ).toContainText('Not working');
    const jobsQueue = page.getByRole('region', { name: /Jobs with no visit/ });
    await expect(jobsQueue).toContainText('Thermostat swap');
    await expectNoA11yViolations(page);

    // Booking on top of the first visit shows the conflict before confirming.
    await jobsQueue.getByRole('button', { name: `Book ${waiting.number}` }).click();
    const dialog = page.getByRole('dialog', { name: `Book ${waiting.number}` });
    await dialog.getByLabel('Date').fill(MONDAY);
    await dialog.getByLabel('Start').fill('10:00');
    await dialog.getByLabel('End').fill('11:30');
    await dialog.getByRole('checkbox', { name: /Test Owner/ }).check();
    await expect(dialog.getByTestId('conflicts')).toContainText(
      // Written as the organization writes dates (en-US here).
      `Already booked on ${booked.number} Annual service (Mar 1, 2027, 9:00 – 11:00 AM)`,
    );
    await dialog.getByRole('button', { name: 'Book anyway' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Give a reason');
    await dialog.getByLabel('Reason for booking anyway').fill('Two-person job, customer asked');
    await dialog.getByRole('button', { name: 'Book anyway' }).click();
    await expect(page.getByText('Visit booked.')).toBeVisible();
    await expect(mondayCell.getByTestId('schedule-visit')).toHaveCount(2);
    await expect(jobsQueue).toContainText('Every open job has a visit.');

    // Moving it to a free slot checks again and needs no reason.
    await mondayCell.getByRole('button', { name: `Move ${waiting.number}` }).click();
    const move = page.getByRole('dialog', { name: `Move or staff ${waiting.number}` });
    await move.getByLabel('Start').fill('13:00');
    await move.getByLabel('End').fill('14:00');
    await expect(move.getByText('Everyone is free and within working hours.')).toBeVisible();
    await move.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Visit saved.')).toBeVisible();
    await expect(mondayCell).toContainText('1:00 PM–2:00 PM');

    // Time off on Tuesday shows on the board and can be cancelled.
    await page.getByRole('button', { name: 'Add time off or block' }).click();
    const off = page.getByRole('dialog', { name: 'Add time off or block' });
    await off.getByLabel('Title').fill('Dentist');
    await off.getByLabel('From').fill('2027-03-02');
    await off.getByLabel('To (inclusive)').fill('2027-03-02');
    await off.getByRole('button', { name: 'Add' }).click();
    await expect(page.getByText('Time off added.')).toBeVisible();
    const tuesday = page.getByRole('cell', { name: 'Test Owner, Tuesday, March 2, 2027' });
    await expect(tuesday.getByTestId('schedule-block')).toContainText('Time off: Dentist');
    await tuesday.getByRole('button', { name: 'Cancel time off Dentist for Test Owner' }).click();
    await expect(page.getByText('Dentist cancelled.')).toBeVisible();
    await expect(tuesday.getByTestId('schedule-block')).toHaveCount(0);

    // Day view and the technician filter.
    await page.getByRole('link', { name: 'Day', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Monday, March 1, 2027' })).toBeVisible();
    await page.getByLabel('Technician').selectOption({ label: 'Unassigned visits' });
    await page.getByRole('button', { name: 'Show' }).click();
    await expect(page.getByRole('rowheader', { name: /Unassigned/ })).toBeVisible();
    await expect(page.getByRole('rowheader', { name: /Test Owner/ })).toHaveCount(0);
  });

  test('[TEAM-001][TEAM-002] team profiles: job title, skills and personal hours', async ({
    page,
  }) => {
    await signUpWithOrganization(page, 'Profile Plumbing');
    await page.goto('/app/team');
    await page.getByRole('button', { name: 'Profile of Test Owner' }).click();
    const dialog = page.getByRole('dialog', { name: 'Test Owner' });
    await dialog.getByLabel('Job title').fill('Lead engineer');
    await dialog.getByLabel('Skills').fill('Gas safe, Boilers');
    await dialog.getByRole('radio', { name: 'Personal hours' }).check();
    await dialog.getByRole('checkbox', { name: 'Works on Friday' }).uncheck();
    await dialog.getByLabel('Monday start').fill('07:00');
    await dialog.getByRole('button', { name: 'Save profile' }).click();
    await expect(page.getByText("Test Owner's profile saved.")).toBeVisible();
    await expect(page.getByText('Lead engineer')).toBeVisible();
    await expect(page.getByRole('list', { name: "Test Owner's skills" })).toContainText('Boilers');
    await expect(page.getByText('Personal working hours')).toBeVisible();

    await page.goto(`/app/schedule?view=week&date=${MONDAY}`);
    await expect(
      page.getByRole('cell', { name: 'Test Owner, Monday, March 1, 2027' }),
    ).toContainText('7:00 AM–5:00 PM');
    await expect(
      page.getByRole('cell', { name: 'Test Owner, Friday, March 5, 2027' }),
    ).toContainText('Not working');
  });
});
