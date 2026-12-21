import { expect, test, type Page } from './test';
import { expectNoA11yViolations } from './a11y';
import { ORIGIN, signUpWithOrganization } from './session';

async function createCustomer(page: Page, organizationId: string) {
  const res = await page.request.post('/api/v1/customers', {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data: { customerType: 'individual', firstName: 'Rita', lastName: 'Requester' },
  });
  expect(res.status(), await res.text()).toBe(201);
  const customer = (await res.json()) as { id: string };
  const location = await page.request.post(`/api/v1/customers/${customer.id}/locations`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data: { line1: '9 Elm St', city: 'Springfield', countryCode: 'US' },
  });
  expect(location.status()).toBe(201);
  return customer;
}

test.describe('[REQ-001][REQ-002] requests', () => {
  test('log a request for a customer, assign it and move it through its lifecycle', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Request Heating');
    await createCustomer(page, user.organization.id);

    await page.goto('/app/requests');
    await expect(page.getByText('No open requests')).toBeVisible();
    await page.getByRole('link', { name: 'New request' }).click();

    const customer = page.getByRole('combobox', { name: 'Customer' });
    await customer.fill('Rita');
    await page.getByRole('option', { name: /Rita Requester/ }).click();
    await expect(customer).toHaveValue('Rita Requester');
    await page.getByLabel('Service location').selectOption({ label: '9 Elm St, Springfield' });
    await page.getByLabel('What do they need?').fill('No hot water');
    await page.getByLabel('Details').fill('Boiler shows error E119.');
    await page.getByLabel('Preferred time').selectOption('morning');
    await page.getByLabel('Assigned to').selectOption({ label: 'Test Owner' });
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Create request' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('REQ-0001 · No hot water');
    await expect(page.getByTestId('request-status')).toContainText('New');
    await expect(page.getByTestId('request-assignee')).toHaveText('Test Owner');
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Mark contacted' }).click();
    await expect(page.getByTestId('request-status')).toContainText('Contacted');
    // Quoted and converted are not offered by hand (C-5).
    await expect(page.getByRole('button', { name: /quoted|convert/i })).toHaveCount(0);

    await page.getByRole('button', { name: 'Decline' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason').fill('Outside service area');
    await dialog.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByTestId('request-status')).toContainText('Declined');

    await page.getByRole('button', { name: 'Reopen' }).click();
    await page.getByRole('dialog').getByLabel('Reason').fill('Customer moved closer');
    await page.getByRole('dialog').getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByTestId('request-status')).toContainText('New');

    await page.getByRole('link', { name: 'Requests', exact: true }).first().click();
    await expect(page.getByTestId('request-counts')).toHaveText('1 open · 0 unassigned');
    await expect(page.getByTestId('request-row')).toContainText('REQ-0001');

    await page.getByTestId('request-row').getByRole('link', { name: 'Rita Requester' }).click();
    const sections = page.getByRole('navigation', { name: 'Customer sections' });
    await sections.getByRole('link', { name: 'Requests' }).click();
    await expect(page.getByRole('link', { name: 'REQ-0001 · No hot water' })).toBeVisible();
    await sections.getByRole('link', { name: 'Activity' }).click();
    await expect(page.getByText('Reopened a request')).toBeVisible();
  });
});

test.describe('[REQ-005] lead source and follow-up', () => {
  test('a follow-up date makes a lead overdue on the list and in the source report', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Follow Heating');
    const customer = await createCustomer(page, user.organization.id);
    // The organization is in America/Chicago (see signUpWithOrganization).
    const chicagoDay = (offsetDays: number) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(
        Date.now() + offsetDays * 86_400_000,
      );
    const post = (data: object) =>
      page.request.post('/api/v1/requests', {
        headers: { origin: ORIGIN, 'x-organization-id': user.organization.id },
        data: { customerId: customer.id, ...data },
      });
    expect((await post({ title: 'Website lead', source: 'website' })).status()).toBe(201);

    await page.goto('/app/requests/new');
    const picker = page.getByRole('combobox', { name: 'Customer' });
    await picker.fill('Rita');
    await page.getByRole('option', { name: /Rita Requester/ }).click();
    await page.getByLabel('What do they need?').fill('Quote for new boiler');
    await page.getByLabel('Source').selectOption('referral');
    await page.getByLabel('Follow up on').fill(chicagoDay(-1));
    await page.getByRole('button', { name: 'Create request' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: /Quote for new boiler/ }),
    ).toBeVisible();
    await expect(page.getByText('Follow-up overdue')).toBeVisible();
    await expect(page.getByTestId('request-follow-up')).not.toHaveText('Not set');

    await page.goto('/app/requests');
    await expect(page.getByTestId('request-counts')).toContainText('1 follow-ups overdue');
    await page.getByRole('link', { name: '1 follow-ups overdue' }).click();
    await expect(page.getByTestId('request-row')).toHaveCount(1);
    await expect(page.getByTestId('request-row')).toContainText('Quote for new boiler');
    await expect(page.getByTestId('request-row')).toContainText('Follow-up overdue');
    await expectNoA11yViolations(page);

    await page.goto('/app/insights/requests');
    const bySource = page.getByTestId('requests-by-source');
    await expect(bySource.getByRole('row', { name: /Referral/ })).toContainText('1');
    await expect(bySource.getByRole('row', { name: /Website/ })).toBeVisible();
    await page.getByLabel('Follow-up').selectOption('overdue');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByTestId('report-row')).toHaveCount(1);
    await expect(page.getByTestId('report-row')).toContainText('Referral');
    await expectNoA11yViolations(page);
  });
});

test.describe('[REQ-004][REQ-006][CUS-004] public request form', () => {
  test('an owner publishes a form; an anonymous visitor submits; the request arrives', async ({
    page,
    browser,
  }) => {
    await signUpWithOrganization(page, 'Form Plumbing');
    await page.goto('/app/settings/request-forms');
    await page.getByRole('button', { name: 'Create online form' }).click();
    const link = page.getByLabel('Link to share');
    await expect(link).toHaveValue(/\/portal\/request\/[\w-]{32}$/);
    const url = new URL(await link.inputValue());
    await expectNoA11yViolations(page);

    const visitorContext = await browser.newContext();
    const visitor = await visitorContext.newPage();
    await visitor.goto(url.pathname);
    await expect(
      visitor.getByRole('heading', { name: 'Request service from Form Plumbing' }),
    ).toBeVisible();
    await expectNoA11yViolations(visitor);
    await visitor.getByRole('button', { name: 'Send request' }).click();
    await expect(visitor.getByText('Enter your name')).toBeVisible();
    await visitor.getByLabel('Your name').fill('Vera Visitor');
    await visitor.getByLabel('Email', { exact: true }).fill('vera@visitor.test');
    await visitor.getByLabel('Address where the work is needed').fill('3 Oak Road');
    await visitor.getByLabel('Town or city').fill('Springfield');
    await visitor.getByLabel('What do you need?').fill('Blocked drain in the garden');
    // CUS-004: the visitor chooses whether to get email updates; ticked by default.
    await expect(
      visitor.getByRole('checkbox', { name: 'Email me updates about this request and my visits' }),
    ).toBeChecked();
    await visitor.getByRole('button', { name: 'Send request' }).click();
    await expect(visitor.getByText('Thank you — we have your request')).toBeVisible();
    await visitorContext.close();

    // The office hears about it in the app: a count on the bell, and an alert that opens it.
    await page.goto('/app/requests');
    const bell = page.getByRole('link', { name: /^Alerts/ });
    await expect(bell.getByTestId('unread-alerts')).toHaveText('1 unread');
    await bell.click();
    const alert = page.getByRole('link', { name: /New request REQ-0001 from Vera Visitor/ });
    await expect(alert).toBeVisible();
    await expect(bell.getByTestId('unread-alerts')).toHaveCount(0);
    await expectNoA11yViolations(page);
    await alert.click();
    await expect(page).toHaveURL(/\/app\/requests\/[\w-]{36}$/);

    await page.goto('/app/requests');
    const row = page.getByTestId('request-row');
    await expect(row).toContainText('REQ-0001 · Blocked drain in the garden');
    await expect(row).toContainText('Vera Visitor');
    // REQ-006: a receipt was queued for the visitor, and the request shows its delivery state.
    // Locally the worker delivers it to Mailpit ("Sent"); CI runs no mail server ("Failed").
    await row.getByRole('link').first().click();
    await page.waitForURL(/\/app\/requests\/[\w-]{36}$/);
    await expect(page.getByTestId('request-acknowledgement')).toContainText(/Queued|Sent|Failed/);

    await page.goto('/app/settings/notifications');
    const receipts = page.getByRole('checkbox', { name: /Send a receipt for web requests/ });
    await expect(receipts).toBeChecked();
    await receipts.uncheck();
    await expect(page.getByText('Customers will no longer get a receipt')).toBeVisible();
    await page.reload();
    await expect(receipts).not.toBeChecked();
    await expect(
      page.getByRole('checkbox', { name: /Email customers about their visits/ }),
    ).not.toBeChecked();

    await page.goto('/app/settings/request-forms');
    await page.getByRole('button', { name: 'Turn off' }).click();
    await expect(page.getByTestId('form-state')).toHaveText('Turned off');
    const late = await browser.newPage();
    await late.goto(url.pathname);
    await expect(late.getByRole('heading', { name: 'This form is not available' })).toBeVisible();
    await late.close();
  });
});
