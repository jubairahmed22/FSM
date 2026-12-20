import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from './test';
import { expectNoA11yViolations } from './a11y';
import { preferencesLinkFor } from './outbox';
import { ORIGIN, signUpWithOrganization, uniqueSuffix } from './session';

async function post<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

test.describe('[CRM-001..004] customers', () => {
  test('create a customer with a location, then manage contacts and notes', async ({ page }) => {
    await signUpWithOrganization(page, 'CRM Heating');
    await page.goto('/app/customers');
    await expect(page.getByRole('heading', { name: 'No customers yet' })).toBeVisible();
    await expectNoA11yViolations(page);

    await page.getByRole('link', { name: 'New customer' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New customer' })).toBeVisible();
    await page.getByLabel('Business').check();
    await page.getByLabel('Company name').fill('Riverside Apartments');
    await page.getByLabel('Email', { exact: true }).fill('office@riverside.test');
    await page.getByLabel('Phone').fill('+1 312 555 0199');
    await page.getByLabel('Tags (optional)').fill('commercial, VIP');
    await page.getByLabel('Add a service location now').check();
    await page.getByLabel('Location name (optional)').fill('Building A');
    await page.getByLabel('Street address').fill('100 River Rd');
    await page.getByLabel('City').fill('Chicago');
    await page.getByLabel('Access instructions (optional)').fill('Code 4321');
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Create customer' }).click();

    await expect(
      page.getByRole('heading', { level: 1, name: 'Riverside Apartments' }),
    ).toBeVisible();
    await expect(page.getByText('Business · commercial, vip')).toBeVisible();
    await expect(page.getByTestId('location-row')).toContainText('Building A');
    await expect(page.getByTestId('location-row')).toContainText('Access: Code 4321');
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Add contact' }).click();
    const contactForm = page.getByRole('form', { name: 'Add contact' });
    await contactForm.getByLabel('Name').fill('Pat Manager');
    await contactForm.getByLabel('Primary contact').check();
    await contactForm.getByRole('button', { name: 'Save contact' }).click();
    await expect(page.getByTestId('contact-row')).toContainText('Pat Manager');
    await expect(page.getByTestId('contact-row')).toContainText('Primary');

    await page.getByRole('link', { name: 'Activity' }).click();
    await page.getByLabel('Add an internal note').fill('Boiler room key at front desk');
    await page.getByRole('button', { name: 'Add note' }).click();
    await expect(page.getByTestId('timeline-entry').first()).toContainText(
      'Boiler room key at front desk',
    );
    await expect(
      page.getByTestId('timeline-entry').filter({ hasText: 'Created the customer' }),
    ).toBeVisible();
    await expect(
      page.getByTestId('timeline-entry').filter({ hasText: 'Added a contact' }),
    ).toBeVisible();
  });

  test('warns about a duplicate and allows a deliberate, explained override', async ({ page }) => {
    await signUpWithOrganization(page);
    const email = `dup-${uniqueSuffix()}@e2e.fsm.test`;
    const first = await page.request.post('/api/v1/customers', {
      headers: {
        origin: 'http://localhost:3000',
        'x-organization-id': (await (await page.request.get('/api/v1/me')).json()).memberships[0]
          .organizationId,
      },
      data: { customerType: 'individual', firstName: 'Jamie', lastName: 'Original', email },
    });
    expect(first.status()).toBe(201);

    await page.goto('/app/customers/new');
    await page.getByLabel('First name').fill('Jamie');
    await page.getByLabel('Last name').fill('Second');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Phone').focus(); // blur email → live check
    await expect(page.getByRole('status').filter({ hasText: 'already exists' })).toContainText(
      'Jamie Original',
    );

    await page.getByRole('button', { name: 'Create customer' }).click();
    await expect(page.getByLabel('Why is this a different customer?')).toBeVisible();
    await page.getByLabel('Why is this a different customer?').fill('Shared family inbox');
    await page.getByRole('button', { name: 'Create anyway' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Jamie Second' })).toBeVisible();
  });

  test('searches, filters and exports the list', async ({ page }) => {
    await signUpWithOrganization(page);
    const me = await (await page.request.get('/api/v1/me')).json();
    const headers = {
      origin: 'http://localhost:3000',
      'x-organization-id': me.memberships[0].organizationId,
    };
    for (const [name, tags] of [
      ['Alpha Dental', ['commercial']],
      ['Beta Homes', []],
      ['Gamma Foods', ['commercial']],
    ] as const) {
      const res = await page.request.post('/api/v1/customers', {
        headers,
        data: { customerType: 'business', companyName: name, tags },
      });
      expect(res.status()).toBe(201);
    }

    await page.goto('/app/customers');
    await expect(page.getByTestId('customer-row')).toHaveCount(3);
    await page.getByRole('searchbox').fill('beta');
    await page.getByRole('button', { name: 'Apply' }).click();
    await expect(page.getByTestId('customer-row')).toHaveCount(1);
    await expect(page.getByTestId('customer-row')).toContainText('Beta Homes');

    await page.goto('/app/customers?tag=commercial&sort=-name');
    await expect(page.getByTestId('customer-row').first()).toContainText('Gamma Foods');
    await expect(page.getByTestId('customer-row')).toHaveCount(2);

    const download = page.waitForEvent('download');
    await page.getByRole('link', { name: 'Export CSV' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^customers-\d{4}-\d{2}-\d{2}\.csv$/);
    const csv = await (await file.createReadStream()).toArray();
    const text = Buffer.concat(csv).toString('utf8');
    expect(text).toContain('Gamma Foods');
    expect(text).not.toContain('Beta Homes');
  });

  test('[CRM-003] the profile gathers related requests, quotes, jobs, invoices, payments and emails', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'History Heating');
    const org = user.organization.id;
    const email = `history-${uniqueSuffix()}@e2e.fsm.test`;
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Hana',
      lastName: 'History',
      email,
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '9 Record Row',
      city: 'Chicago',
      countryCode: 'US',
    });
    const request = await post<{ id: string; number: string }>(page, org, '/requests', {
      customerId: customer.id,
      title: 'Noisy boiler',
      source: 'phone',
    });
    const line = {
      itemType: 'service',
      name: 'Service visit',
      quantity: '1',
      unitPrice: '90',
      taxTreatment: 'taxable',
    };
    const quote = await post<{ id: string; number: string; version: number }>(
      page,
      org,
      '/quotes',
      {
        customerId: customer.id,
        serviceLocationId: location.id,
        title: 'Boiler quote',
        lines: [line],
      },
    );
    await post(page, org, `/quotes/${quote.id}/send`, { version: quote.version, email });
    const job = await post<{ id: string; number: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Boiler service',
      lines: [line],
    });
    const invoice = await post<{ id: string; number: string; version: number }>(
      page,
      org,
      `/jobs/${job.id}/invoices`,
      {},
    );
    await post(page, org, `/invoices/${invoice.id}/issue`, { version: invoice.version, email });
    await post(page, org, `/invoices/${invoice.id}/payments`, {
      amount: '25.00',
      method: 'bank_transfer',
      // Today where the organization is (America/Chicago), not in UTC.
      receivedOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(
        new Date(),
      ),
      idempotencyKey: randomUUID(),
    });

    const sections = page.getByRole('navigation', { name: 'Customer sections' });
    await page.goto(`/app/customers/${customer.id}`);
    await sections.getByRole('link', { name: 'Requests' }).click();
    await expect(page.getByTestId('linked-request')).toHaveCount(1);
    await expect(
      page.getByRole('link', { name: `${request.number} · Noisy boiler` }),
    ).toHaveAttribute('href', `/app/requests/${request.id}`);

    await sections.getByRole('link', { name: 'Quotes' }).click();
    await expect(
      page.getByRole('link', { name: `${quote.number} · Boiler quote` }),
    ).toHaveAttribute('href', `/app/quotes/${quote.id}`);
    await sections.getByRole('link', { name: 'Jobs' }).click();
    await expect(page.getByTestId('linked-job')).toContainText('Boiler service');
    await sections.getByRole('link', { name: 'Invoices and payments' }).click();
    await expect(page.getByTestId('linked-invoice')).toContainText(invoice.number);
    await expect(page.getByTestId('customer-balance')).toContainText('Outstanding balance');
    await expectNoA11yViolations(page);

    // The activity shows what happened, what the customer was sent, and links to each record.
    await sections.getByRole('link', { name: 'Activity' }).click();
    const entries = page.getByTestId('timeline-entry');
    await expect(entries.filter({ hasText: 'Logged a request' })).toBeVisible();
    await expect(entries.filter({ hasText: 'Recorded a payment' })).toContainText(
      `Open invoice ${invoice.number}`,
    );
    const invoiceEmail = entries.filter({ hasText: 'Emailed an invoice' });
    await expect(invoiceEmail).toContainText(`to ${email}`);
    await expect(invoiceEmail).toContainText(/Queued|Sent/);
    await expect(entries.filter({ hasText: 'Emailed a quote' })).toContainText('Email');
    await expectNoA11yViolations(page);
    await entries
      .filter({ hasText: 'Sent a quote' })
      .getByRole('link', { name: `Open quote ${quote.number}` })
      .click();
    await expect(page).toHaveURL(new RegExp(`/app/quotes/${quote.id}$`));
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Boiler quote');
  });
});

test.describe('customer CSV import (PRD 19.3)', () => {
  test('a spreadsheet is mapped, previewed with duplicates and imported', async ({ page }) => {
    const { organization } = await signUpWithOrganization(page, 'Import Heating');
    await post(page, organization.id, '/customers', {
      customerType: 'individual',
      firstName: 'Existing',
      lastName: 'Person',
      email: 'kept@import.test',
    });

    const csv = [
      'First Name,Surname,E-mail,Mobile,Street Address,Town,Zip,Favourite colour',
      'Nia,North,nia@import.test,312 555 0101,"1 Elm St, Unit 2",Chicago,60601,blue',
      'Kept,Again,KEPT@import.test,,,,,red',
      ',,broken-email,,,,,green',
    ].join('\r\n');

    await page.goto('/app/customers');
    await page.getByRole('link', { name: 'Import CSV' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Import customers' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Download template' })).toHaveAttribute(
      'download',
      'customer-import-template.csv',
    );
    await page.getByLabel('CSV file', { exact: true }).setInputFiles({
      name: 'old-system.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv),
    });
    await expect(page.getByTestId('import-file')).toHaveText('old-system.csv: 3 rows');

    // Headings were matched automatically; the unknown column is ignored.
    await expect(page.getByRole('combobox', { name: 'Import First Name as' })).toHaveValue(
      'firstName',
    );
    await expect(page.getByRole('combobox', { name: 'Import Zip as' })).toHaveValue('postalCode');
    await expect(page.getByRole('combobox', { name: 'Import Favourite colour as' })).toHaveValue(
      '',
    );
    // Mapping two columns to one field is caught before anything is sent.
    await page.getByRole('combobox', { name: 'Import Favourite colour as' }).selectOption('email');
    await expect(page.getByText('Two columns are matched to Email. Pick one.')).toHaveCount(2);
    await expect(page.getByRole('button', { name: 'Check rows' })).toBeDisabled();
    await page.getByRole('combobox', { name: 'Import Favourite colour as' }).selectOption('');
    await expectNoA11yViolations(page);

    await page.getByRole('button', { name: 'Check rows' }).click();
    await expect(page.getByTestId('import-counts')).toHaveText(
      '1 ready, 1 possible duplicates, 1 with problems.',
    );
    const duplicate = page.locator('tr[data-row="2"]');
    await expect(duplicate).toContainText('Possible duplicate');
    await expect(duplicate.getByRole('link', { name: 'Existing Person' })).toBeVisible();
    await expect(page.locator('tr[data-row="3"]')).toContainText('Email:');
    await expectNoA11yViolations(page);

    await duplicate.getByLabel('Create anyway').check();
    await page.getByRole('button', { name: 'Import 2 customers' }).click();
    await expect(page.getByTestId('import-result')).toHaveText(
      '2 created, 0 skipped as duplicates, 1 not imported.',
    );
    await expect(page.getByText('Rows not imported: 3.')).toBeVisible();

    await page.getByRole('link', { name: 'View customers' }).click();
    await page.getByRole('link', { name: 'Nia North' }).click();
    await expect(page.getByTestId('location-row')).toContainText('1 Elm St, Unit 2');
    await expect(page.getByTestId('location-row')).toContainText('Chicago');
  });
});

test.describe('[CRM-005] service-email preferences', () => {
  test('a customer turns service emails off from the link; the team sees who and when', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Prefs Plumbing');
    const org = user.organization.id;
    const form = await post<{ token: string }>(page, org, '/request-forms', {});
    const email = `prefs-${uniqueSuffix()}@example.test`;
    const submitted = await page.request.post(
      `/api/v1/public/request-forms/${form.token}/requests`,
      {
        headers: { origin: ORIGIN },
        data: {
          name: 'Pat Prefs',
          email,
          addressLine1: '4 Lane End',
          city: 'Springfield',
          description: 'Dripping tap',
        },
      },
    );
    expect(submitted.status()).toBe(202);

    const customerContext = await browser.newContext();
    const customerPage = await customerContext.newPage();
    await customerPage.goto(await preferencesLinkFor(email));
    await expect(
      customerPage.getByRole('heading', { name: 'Emails from Prefs Plumbing' }),
    ).toBeVisible();
    await expectNoA11yViolations(customerPage);
    await customerPage.getByRole('button', { name: 'Stop service emails' }).click();
    await expect(customerPage.getByTestId('email-preference-state')).toHaveText(
      'Done. You will no longer get service emails.',
    );
    await expect(
      customerPage.getByRole('button', { name: 'Turn service emails back on' }),
    ).toBeVisible();
    await customerPage.goto('/portal/email-preferences#not-a-real-token-at-all-123');
    await expect(
      customerPage.getByRole('heading', { name: 'This link is not available' }),
    ).toBeVisible();
    await customerContext.close();

    await page.goto('/app/customers');
    await page.getByRole('link', { name: 'Pat Prefs' }).click();
    const consent = page.getByTestId('customer-service-emails');
    await expect(consent).toContainText('No');
    await expect(consent).toContainText('Turned off by the customer from an email link');
  });

  test('the overview shows open work and money at a glance, linking to each tab', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Glance Heating');
    const org = user.organization.id;
    const me = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } };
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Gia',
      lastName: 'Glance',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '3 Look St',
      city: 'Springfield',
      countryCode: 'US',
    });
    await page.goto(`/app/customers/${customer.id}`);
    const glance = page.getByTestId('customer-glance');
    await expect(glance).toContainText('Nothing waiting');
    await expect(glance).toContainText('Nothing owed');

    await post(page, org, '/requests', {
      customerId: customer.id,
      title: 'Leaky tap',
      source: 'phone',
    });
    await post(page, org, '/quotes', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'New tap',
      lines: [
        {
          itemType: 'service',
          name: 'Tap',
          quantity: '1',
          unitPrice: '180',
          taxTreatment: 'exempt',
        },
      ],
    });
    const job = await post<{ id: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Fit tap',
    });
    await post(page, org, `/jobs/${job.id}/visits`, {
      startAt: '2031-05-06T15:00:00Z',
      endAt: '2031-05-06T16:00:00Z',
      assigneeIds: [me.user.id],
    });

    await page.goto(`/app/customers/${customer.id}`);
    await expect(glance.getByRole('link', { name: /Open requests\s*1/ })).toContainText(
      'Leaky tap',
    );
    await expect(glance.getByRole('link', { name: /Open quotes\s*1/ })).toContainText('$180.00');
    await expect(glance.getByRole('link', { name: /Open jobs\s*1/ })).toContainText('Next visit');
    await expectNoA11yViolations(page);
    await glance.getByRole('link', { name: /Open quotes/ }).click();
    await expect(page).toHaveURL(/\?tab=quotes$/);
    await expect(page.getByRole('link', { name: /New tap/ })).toBeVisible();
  });
});
