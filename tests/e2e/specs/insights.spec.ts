import { expect, test, type Page } from './test';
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

/** A calendar day in the organization's timezone (signUpWithOrganization uses Chicago). */
function chicagoDay(offsetDays: number): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

const line = (price: string) => ({
  itemType: 'service',
  name: 'Labour',
  quantity: '1',
  unitPrice: price,
  taxTreatment: 'taxable',
});

test.describe('[REP-001][REP-002] dashboard and reports', () => {
  test('dashboard figures drill down to report rows and the CSV export', async ({ page }) => {
    const user = await signUpWithOrganization(page, 'Insight Heating');
    const org = user.organization.id;
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Rita',
      lastName: 'Radiator',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '9 Warm St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = (title: string) =>
      post<{ id: string; number: string }>(page, org, '/jobs', {
        customerId: customer.id,
        serviceLocationId: location.id,
        title,
      });
    // A visit booked shortly from now, with nobody assigned yet.
    const booked = await job('Boiler service');
    const start = new Date(Date.now() + 10 * 60_000);
    await post(page, org, `/jobs/${booked.id}/visits`, {
      startAt: start.toISOString(),
      endAt: new Date(start.getTime() + 60 * 60_000).toISOString(),
    });
    // A ready job without a visit is waiting to be scheduled.
    await job('Leak check');
    // One quote sent and waiting for the customer.
    const quote = await post<{ id: string; version: number }>(page, org, '/quotes', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Radiator replacement',
      lines: [line('250')],
    });
    await post(page, org, `/quotes/${quote.id}/send`, { version: quote.version });
    // One invoice issued and unpaid.
    const invoice = await post<{ id: string; version: number }>(page, org, '/invoices', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Callout',
      lines: [line('80')],
    });
    await post(page, org, `/invoices/${invoice.id}/issue`, { version: invoice.version });

    // REP-001: the figures that need attention now.
    await page.goto('/app/overview');
    const metric = (id: string) => page.getByTestId(`metric-${id}`);
    const value = (id: string) => metric(id).getByTestId('metric-value');
    await expect(page.getByRole('heading', { level: 2, name: 'Figures right now' })).toBeVisible();
    // The work queue lists the visit with nobody on it, linked to its job.
    const queue = page.getByRole('region', { name: 'Needs attention' });
    const unassignedGroup = queue.getByTestId('attention-unassigned_visit');
    await expect(unassignedGroup.getByTestId('attention-count')).toHaveText(', 1');
    await expect(unassignedGroup.getByRole('link', { name: /Boiler service$/ })).toHaveAttribute(
      'href',
      `/app/jobs/${booked.id}`,
    );
    await expect(unassignedGroup).toContainText(/Starts in \d+ minutes/);
    await expect(queue.getByTestId('attention-overdue_invoice')).toHaveCount(0);
    // Each group opens in full on its own page.
    await page.goto('/app/attention/unassigned_visit');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Visits with nobody assigned' }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /Boiler service$/ })).toBeVisible();
    await expectNoA11yViolations(page);
    await page.goto('/app/attention/quiet_quote');
    await expect(page.getByTestId('attention-clear')).toHaveText('Nothing here right now.');
    await page.goto('/app/overview');
    await expect(page.getByTestId('dashboard-as-of')).toContainText('America/Chicago time');
    await expect(value('unassigned-visits')).toHaveText('1');
    await expect(value('jobs-to-schedule')).toHaveText('1');
    await expect(value('new-requests')).toHaveText('0');
    await expect(value('quotes-awaiting')).toHaveText('1');
    await expect(metric('quotes-awaiting').getByTestId('metric-amount')).toHaveText('$250.00');
    await expect(value('quote-drafts')).toHaveText('0');
    await expect(value('invoices-outstanding')).toHaveText('1');
    await expect(metric('invoices-outstanding').getByTestId('metric-amount')).toHaveText('$80.00');
    await expect(value('invoices-overdue')).toHaveText('0');
    // A figure's link names the figure, and its definition is read after it.
    const unassigned = page.getByRole('link', { name: /^Unassigned visits\s?1$/ });
    await expect(unassigned).toHaveAccessibleDescription(
      'Open visits, scheduled or not, with nobody assigned.',
    );
    await expect(page.getByRole('link', { name: 'This month' })).toHaveAttribute(
      'aria-current',
      'true',
    );

    // Custom dates around today: the period figures follow the form.
    const from = chicagoDay(-1);
    const to = chicagoDay(1);
    const dates = page.getByRole('form', { name: 'Custom dates' });
    await dates.getByLabel('From').fill(from);
    await dates.getByLabel('To').fill(to);
    await dates.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(new RegExp(`from=${from}&to=${to}`));
    await expect(page.getByRole('link', { name: 'This month' })).not.toHaveAttribute(
      'aria-current',
      'true',
    );
    await expect(value('scheduled-visits')).toHaveText('1');
    await expect(value('quotes-sent')).toHaveText('1');
    await expect(value('approval-rate')).toHaveText('0%');
    await expect(metric('approval-rate')).toContainText('0 of 1 quotes');
    await expect(value('invoices-issued')).toHaveText('1');
    await expect(metric('invoices-issued').getByTestId('metric-amount')).toHaveText('$80.00');
    await expectNoA11yViolations(page);

    // Dates the API refuses keep the "now" figures and explain what to fix.
    await page.goto(`/app/overview?from=${to}&to=${from}`);
    await expect(
      page.getByRole('alert').filter({ hasText: 'the start must come first' }),
    ).toBeVisible();
    await expect(value('unassigned-visits')).toHaveText('1');
    await expect(metric('scheduled-visits')).toHaveCount(0);

    // REP-002: each figure opens the rows it counts, and the export holds the same rows.
    await page.goto(`/app/overview?from=${from}&to=${to}`);
    await metric('scheduled-visits').getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/app/insights/visits\\?from=${from}&to=${to}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Reports' })).toBeVisible();
    await expect(page.getByTestId('report-summary')).toContainText(`1 visit from ${from} to ${to}`);
    const rows = page.getByTestId('report-row');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText(`${booked.number} Boiler service`);
    await expect(rows.first()).toContainText('Nobody');
    const exportHref = await page.getByRole('link', { name: 'Export CSV' }).getAttribute('href');
    const csv = await page.request.get(exportHref!);
    expect(csv.status()).toBe(200);
    expect(csv.headers()['content-type']).toContain('text/csv');
    expect(csv.headers()['content-disposition']).toContain(`visits-${from}-to-${to}.csv`);
    const csvLines = (await csv.text()).trim().split('\r\n');
    expect(csvLines).toHaveLength(2);
    expect(csvLines[1]).toContain('Boiler service');
    await expectNoA11yViolations(page);

    // The tabs keep the dates; the quote report lists the quote sent in the period.
    await page
      .getByRole('navigation', { name: 'Reports' })
      .getByRole('link', { name: 'Quotes' })
      .click();
    await expect(page).toHaveURL(new RegExp(`/app/insights/quotes\\?from=${from}&to=${to}$`));
    await expect(page.getByTestId('report-summary')).toContainText(`1 quote from ${from} to ${to}`);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Radiator replacement');
    await expect(rows.first()).toContainText('$250.00');

    // Filters change the rows: no quote sent in the period has been approved yet.
    await page.getByLabel('Status').selectOption('won');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page).toHaveURL(/status=won/);
    await expect(page.getByTestId('report-summary')).toContainText('0 quotes');
    await expect(page.getByRole('heading', { name: 'No quotes match' })).toBeVisible();

    // The outstanding figure opens the unpaid invoice with its balance.
    await page.goto('/app/overview');
    await metric('invoices-outstanding').getByRole('link').click();
    await expect(page).toHaveURL(/\/app\/insights\/invoices\?status=outstanding$/);
    await expect(page.getByTestId('report-summary')).toContainText('1 invoice for all dates');
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText('Callout');
    await expect(page.getByLabel('Status')).toHaveValue('outstanding');
    await expectNoA11yViolations(page);
  });
});
