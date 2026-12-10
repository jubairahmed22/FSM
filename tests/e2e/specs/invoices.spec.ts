import { expect, test, type Page } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { invoiceLinkFor } from './outbox';
import { ORIGIN, signUpWithOrganization, uniqueSuffix } from './session';

async function post<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  return (await res.json()) as T;
}

test.describe('[FIN-001][FIN-002][FIN-003][FIN-004][FIN-005][CUS-002][JOB-006] invoices', () => {
  test('bill a job, issue it, take payments and show the customer their balance', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Invoice Electrics');
    const org = user.organization.id;
    const email = `billing-${uniqueSuffix()}@e2e.fsm.test`;
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Wendy',
      lastName: 'Watts',
      email,
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '12 Volt Ave',
      city: 'Springfield',
      countryCode: 'US',
    });
    const job = await post<{ id: string }>(page, org, '/jobs', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Panel upgrade',
      internalNotes: 'Gate code 4321',
      lines: [
        {
          itemType: 'service',
          name: 'Panel swap',
          quantity: '1',
          unitPrice: '400',
          taxTreatment: 'taxable',
        },
      ],
    });

    // JOB-006: create the invoice from the job page.
    await page.goto(`/app/jobs/${job.id}`);
    await page.getByRole('button', { name: 'Create invoice' }).click();
    const create = page.getByRole('dialog', { name: 'Create an invoice' });
    await expect(create.getByLabel(/The whole job/)).toBeChecked();
    await create.getByRole('button', { name: 'Create draft' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: /INV-0001 · Panel upgrade/ }),
    ).toBeVisible();
    await expect(page.getByTestId('invoice-status')).toHaveText('Draft');
    await expect(page.getByTestId('invoice-line')).toHaveCount(1);
    await expect(page.getByTestId('invoice-total')).toHaveText('$400.00');
    await expectNoA11yViolations(page);

    // FIN-001/002: edit the draft, then issue and email it.
    await page.getByRole('link', { name: 'Edit' }).click();
    await page.getByLabel('Internal notes').fill('Customer prefers email');
    await page.getByRole('button', { name: 'Save invoice' }).click();
    await expect(page.getByText('Invoice saved.')).toBeVisible();
    await page.getByRole('button', { name: 'Issue invoice' }).click();
    const issue = page.getByRole('dialog', { name: 'Issue INV-0001' });
    await expect(issue.getByLabel('Email address')).toHaveValue(email);
    await issue.getByRole('button', { name: 'Issue invoice' }).click();
    await expect(page.getByRole('dialog', { name: 'Invoice emailed' })).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('invoice-status')).toHaveText('Issued');
    await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);

    // FIN-003/004: a partial payment, then an overpayment is refused, then the rest.
    await page.getByRole('button', { name: 'Record payment' }).click();
    let pay = page.getByRole('dialog', { name: 'Record a payment for INV-0001' });
    await expect(pay.getByLabel('Amount (USD)')).toHaveValue('400.00');
    await pay.getByLabel('Amount (USD)').fill('150');
    await pay.getByLabel('Method').selectOption('check');
    await pay.getByLabel('Reference (optional)').fill('Check 1001');
    await expectNoA11yViolations(page);
    await pay.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByText('Payment recorded. $250.00 still due.')).toBeVisible();
    await expect(page.getByTestId('invoice-status')).toHaveText('Partially paid');
    await expect(page.getByTestId('payment-row')).toHaveCount(1);
    await expect(page.getByTestId('payment-row')).toContainText('Check 1001');

    await page.getByRole('button', { name: 'Record payment' }).click();
    pay = page.getByRole('dialog', { name: 'Record a payment for INV-0001' });
    await pay.getByLabel('Amount (USD)').fill('300');
    await pay.getByRole('button', { name: 'Record payment' }).click();
    await expect(pay.getByText(/The most you can record is the balance/)).toBeVisible();
    await pay.getByLabel('Amount (USD)').fill('250');
    await pay.getByRole('button', { name: 'Record payment' }).click();
    await expect(page.getByText('INV-0001 is paid in full.')).toBeVisible();
    await expect(page.getByTestId('invoice-status')).toHaveText('Paid');
    // FIN-005: a paid invoice cannot be voided.
    await expect(page.getByRole('button', { name: 'Void invoice' })).toHaveCount(0);

    // CUS-002: the customer page shows the document and payments, never internal notes.
    const customerContext = await browser.newContext();
    const customerPage = await customerContext.newPage();
    await customerPage.goto(`${ORIGIN}${await invoiceLinkFor(email)}`);
    await expect(customerPage.getByTestId('public-invoice-status')).toContainText('Paid in full');
    await expect(customerPage.getByTestId('invoice-document')).toContainText('Panel swap');
    await expect(customerPage.getByTestId('document-balance')).toHaveText('$0.00');
    await expect(customerPage.getByText('Payments received')).toBeVisible();
    await expect(customerPage.getByText('Customer prefers email')).toHaveCount(0);
    await expect(customerPage.getByText('Gate code 4321')).toHaveCount(0);
    await expectNoA11yViolations(customerPage);
    await customerContext.close();

    // The job and the customer list the invoice; the list filters by derived status.
    await page.goto(`/app/customers/${customer.id}?tab=invoices`);
    await expect(page.getByTestId('linked-invoice')).toContainText('INV-0001');
    await expect(page.getByTestId('customer-balance')).toContainText('$0.00');
    await page.goto('/app/invoices?status=paid');
    await expect(page.getByTestId('invoice-row')).toHaveCount(1);
    await page.goto('/app/invoices');
    await expect(page.getByText('No open invoices')).toBeVisible();
    await expectNoA11yViolations(page);
  });

  test('a manual invoice can be voided with a reason and its link stops working', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Void Roofing');
    const org = user.organization.id;
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Vic',
      lastName: 'Void',
    });
    await post(page, org, `/customers/${customer.id}/locations`, {
      line1: '1 Slate Rd',
      city: 'Springfield',
      countryCode: 'US',
    });

    await page.goto(`/app/customers/${customer.id}?tab=invoices`);
    await page.getByRole('link', { name: 'New invoice for this customer' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'New invoice' })).toBeVisible();
    await page.getByLabel('Service location').selectOption({ index: 1 });
    await page.getByLabel('Title').fill('Gutter clean');
    await page.getByRole('button', { name: 'Add custom line' }).click();
    await page.getByLabel('Line 1 name').fill('Gutter clean');
    await page.getByLabel('Line 1 unit price').fill('80');
    await page.getByRole('button', { name: 'Create invoice' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: /INV-0001 · Gutter clean/ }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Issue invoice' }).click();
    const issue = page.getByRole('dialog', { name: 'Issue INV-0001' });
    await issue.getByLabel('Email the link to the customer').uncheck();
    await issue.getByRole('button', { name: 'Issue invoice' }).click();
    const linkDialog = page.getByRole('dialog', { name: 'Customer link ready' });
    const url = await linkDialog.getByLabel('Customer link').inputValue();
    await linkDialog.getByRole('button', { name: 'Done' }).click();

    await page.getByRole('button', { name: 'Void invoice' }).click();
    const dialog = page.getByRole('dialog', { name: 'Void INV-0001' });
    await dialog.getByRole('textbox').fill('Billed the wrong customer');
    await dialog.getByRole('button', { name: 'Void invoice' }).click();
    await expect(page.getByTestId('invoice-status')).toHaveText('Void');
    await expect(page.getByText('Billed the wrong customer')).toBeVisible();

    await page.goto(url);
    await expect(page.getByRole('heading', { name: 'This link is not available' })).toBeVisible();
  });
});
