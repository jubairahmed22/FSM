import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(
  page: Page,
  organizationId: string,
  path: string,
  data: object,
  status = 201,
) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(status);
  return (await res.json()) as T;
}

async function customerWithLocation(page: Page, org: string) {
  const customer = await api<{ id: string }>(page, org, '/customers', {
    customerType: 'individual',
    firstName: 'Jamie',
    lastName: 'Jobs',
    email: 'jamie.jobs@example.test',
    phone: '+1 555 0142',
  });
  await api(page, org, `/customers/${customer.id}/locations`, {
    line1: '40 Elm St',
    city: 'Springfield',
    countryCode: 'US',
  });
  return customer;
}

test.describe('[JOB-001][JOB-002][JOB-003][REQ-003] jobs and visits', () => {
  test('turn a request into a job, book and reschedule a visit, hold and resume', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Job Plumbing');
    const org = user.organization.id;
    const customer = await customerWithLocation(page, org);
    const request = await api<{ id: string; number: string }>(page, org, '/requests', {
      customerId: customer.id,
      title: 'Burst pipe under sink',
      description: 'Water everywhere',
      source: 'phone',
    });

    await page.goto(`/app/requests/${request.id}`);
    await page.getByRole('link', { name: 'Create job' }).click();
    await expect(page.getByRole('heading', { name: 'New job' })).toBeVisible();
    await expect(page.getByLabel('Title')).toHaveValue('Burst pipe under sink');
    await page.getByLabel('Service location').selectOption({ label: '40 Elm St, Springfield' });
    await page.getByLabel('Priority').selectOption('urgent');
    await page.getByLabel('Expected duration (hours)').fill('3');
    await page.getByLabel('Instructions for the team').fill('Shut off valve is in the garage');
    await page.getByRole('button', { name: 'Add custom line' }).click();
    await page.getByLabel('Line 1 name').fill('Emergency call-out');
    await page.getByLabel('Line 1 unit price').fill('120');
    await page.getByRole('button', { name: 'Create job' }).click();

    await expect(
      page.getByRole('heading', { name: /J-0001 · Burst pipe under sink/ }),
    ).toBeVisible();
    await expect(page.getByTestId('job-status')).toHaveText('Ready to schedule');
    await expect(page.getByTestId('job-priority')).toHaveText('Urgent');
    await expect(page.getByTestId('job-total')).toHaveText('$120.00');
    await expect(page.getByText('Internal — never shown to the customer.')).toBeVisible();
    await expect(page.getByRole('link', { name: request.number })).toBeVisible();
    // Call, email or get directions straight from the job.
    await expect(page.getByRole('link', { name: '+1 555 0142' })).toHaveAttribute(
      'href',
      'tel:+1 555 0142',
    );
    await expect(page.getByRole('link', { name: 'jamie.jobs@example.test' })).toHaveAttribute(
      'href',
      'mailto:jamie.jobs@example.test',
    );
    await expect(page.getByRole('link', { name: /Directions/ })).toHaveAttribute(
      'href',
      /google\.com\/maps\/search\/.*40%20Elm%20St/,
    );

    // Book a visit in the organization's zone with the owner as technician.
    await page.getByRole('button', { name: 'Add visit' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add visit' });
    await dialog.getByLabel('Date', { exact: true }).fill('2030-03-12');
    await dialog.getByLabel('Start', { exact: true }).fill('08:00');
    await expect(dialog.getByLabel('End', { exact: true })).toHaveValue('12:00');
    await dialog.getByLabel('End', { exact: true }).fill('11:30');
    await dialog.getByLabel(/Test Owner/).check();
    await dialog.getByRole('button', { name: 'Add visit' }).click();
    await expect(page.getByTestId('job-status')).toHaveText('Scheduled');
    const visit = page.getByRole('listitem', { name: 'Visit 1' });
    await expect(visit.getByTestId('visit-window')).toHaveText(
      'Tue, Mar 12, 2030, 8:00 AM–11:30 AM',
    );
    await expect(visit.getByRole('list', { name: 'Visit 1 technicians' })).toContainText(
      'Test Owner',
    );
    await expectNoA11yViolations(page);

    // Reschedule into another zone: shown with the zone name.
    await visit.getByRole('button', { name: 'Reschedule visit 1' }).click();
    const edit = page.getByRole('dialog', { name: 'Reschedule visit' });
    await expect(edit.getByLabel('Start', { exact: true })).toHaveValue('08:00');
    await edit.getByLabel('Date', { exact: true }).fill('2030-03-13');
    await edit.getByLabel('Time zone').selectOption('America/New_York');
    await edit.getByRole('button', { name: 'Save visit' }).click();
    await expect(visit.getByTestId('visit-window')).toHaveText(
      'Wed, Mar 13, 2030, 8:00 AM–11:30 AM (America/New York)',
    );

    await page.getByRole('button', { name: 'Put on hold' }).click();
    await page.getByLabel('Reason').fill('Waiting for parts');
    await page.getByRole('dialog').getByRole('button', { name: 'Put on hold' }).click();
    await expect(page.getByTestId('job-status')).toHaveText('On hold');
    await expect(page.getByTestId('job-status-reason')).toContainText('Waiting for parts');
    await page.getByRole('button', { name: 'Resume' }).click();
    await expect(page.getByTestId('job-status')).toHaveText('Scheduled');

    await visit.getByRole('button', { name: 'Remove Test Owner from visit 1' }).click();
    await expect(visit.getByText('Unassigned')).toBeVisible();
    await visit.getByRole('button', { name: 'Cancel visit' }).click();
    await page.getByLabel('Reason').fill('Customer rescheduling');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel visit' }).click();
    await expect(page.getByTestId('job-status')).toHaveText('Ready to schedule');
    await expect(visit).toContainText('Cancelled: Customer rescheduling');

    await page.goto(`/app/requests/${request.id}`);
    await expect(page.getByTestId('request-status')).toHaveText('Converted');
    await expect(page.getByTestId('linked-job')).toContainText('J-0001');
    await page.goto('/app/jobs');
    await expect(page.getByTestId('job-row')).toHaveCount(1);
  });
});

test.describe('[QUO-005] approved quote to job', () => {
  test('converts an approved quote once, carrying its lines', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Convert Heating');
    const org = user.organization.id;
    const customer = await customerWithLocation(page, org);
    const location = (
      (await (
        await page.request.get(`/api/v1/customers/${customer.id}`, {
          headers: { 'x-organization-id': org },
        })
      ).json()) as { locations: { id: string }[] }
    ).locations[0]!;
    const quote = await api<{ id: string; version: number }>(page, org, '/quotes', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'New radiators',
      terms: 'Pay on completion',
      lines: [
        {
          itemType: 'material',
          name: 'Radiator',
          quantity: '3',
          unitPrice: '200',
          taxTreatment: 'taxable',
        },
      ],
    });
    const sent = await api<{ customerUrl: string; quote: { version: number } }>(
      page,
      org,
      `/quotes/${quote.id}/send`,
      { version: quote.version, email: null },
      200,
    );
    const respond = await page.request.post('/api/v1/public/quotes/respond', {
      headers: { origin: ORIGIN },
      data: {
        token: sent.customerUrl.split('#')[1],
        revision: 1,
        action: 'approve',
        name: 'Jamie Jobs',
      },
    });
    expect(respond.status()).toBe(200);

    await page.goto(`/app/quotes/${quote.id}`);
    await page.getByRole('button', { name: 'Convert to job' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Create job' }).click();
    await expect(page.getByRole('heading', { name: /J-0001 · New radiators/ })).toBeVisible();
    await expect(page.getByTestId('job-total')).toHaveText('$600.00');
    await expect(page.getByTestId('job-line')).toContainText('Radiator');
    await expect(page.getByText('Pay on completion')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Q-0001 (revision 1)' })).toBeVisible();

    await page.goto(`/app/quotes/${quote.id}`);
    await expect(page.getByTestId('quote-status')).toHaveText('Converted');
    await expect(page.getByRole('button', { name: 'Convert to job' })).toHaveCount(0);
    await expect(page.getByTestId('linked-job')).toContainText('J-0001');
  });

  test('[TEC-004] the office sees the time clocked on a visit and corrects it with a reason', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Clocked Plumbing');
    const org = user.organization.id;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };
    const customer = await customerWithLocation(page, org);
    const location = (
      (await (
        await page.request.get(`/api/v1/customers/${customer.id}`, {
          headers: { 'x-organization-id': org },
        })
      ).json()) as { locations: { id: string }[] }
    ).locations[0]!;
    const job = await api<{ id: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Boiler service',
    });
    const now = Date.now() - (Date.now() % 60_000);
    const booked = await api<{ visits: { id: string }[] }>(page, org, `/jobs/${job.id}/visits`, {
      startAt: new Date(now - 2 * 3600_000).toISOString(),
      endAt: new Date(now + 3600_000).toISOString(),
      assigneeIds: [me.user.id],
    });
    const visitId = booked.visits[0]!.id;
    // The technician's day, sent as the field app would: 30 min travel, 1 h on site.
    const steps: [string, number][] = [
      ['en_route', 120],
      ['arrive', 90],
      ['start_work', 89],
      ['complete', 30],
    ];
    for (const [action, minutesAgo] of steps) {
      await api(
        page,
        org,
        `/field/visits/${visitId}/actions`,
        {
          operationId: crypto.randomUUID(),
          occurredAt: new Date(now - minutesAgo * 60_000).toISOString(),
          action,
        },
        200,
      );
    }

    await page.goto(`/app/jobs/${job.id}`);
    const time = page.getByRole('region', { name: 'Visit 1 time' });
    await expect(time.getByTestId('time-entry')).toHaveCount(2);
    await expect(time.getByTestId('time-entry').first()).toContainText('Travel');
    await expect(time.getByTestId('time-entry').first()).toContainText('30 min');
    await expect(time.getByTestId('time-totals')).toHaveText(
      'Total: Travel 30 min · On site 1 h 00 min',
    );

    await time.getByRole('button', { name: /Correct on site time of/ }).click();
    const dialog = page.getByRole('dialog', { name: /Correct on site time of/ });
    // 15 minutes earlier, carrying the date back when that crosses midnight.
    const endDate = dialog.getByLabel('End date');
    const endTime = dialog.getByLabel('End time');
    const wall = new Date(`${await endDate.inputValue()}T${await endTime.inputValue()}:00Z`);
    const earlier = new Date(wall.getTime() - 15 * 60_000).toISOString();
    await endDate.fill(earlier.slice(0, 10));
    await endTime.fill(earlier.slice(11, 16));
    await dialog.getByRole('button', { name: 'Save correction' }).click();
    await expect(dialog.getByText('Give a reason')).toHaveCount(0);
    await dialog.getByLabel('Reason').fill('Left site earlier; clocked out late');
    await dialog.getByRole('button', { name: 'Save correction' }).click();
    await expect(page.getByText('Time corrected.')).toBeVisible();
    await expect(time.getByTestId('time-entry').nth(1)).toContainText('corrected');
    await expect(time.getByTestId('time-totals')).toHaveText(
      'Total: Travel 30 min · On site 45 min',
    );
    await expectNoA11yViolations(page);
  });
});
