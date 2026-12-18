import { expect, test, type Page } from '@playwright/test';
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

/** An issued invoice for $100.00; returns its id and customer link. */
async function issuedInvoice(page: Page, org: string, title: string) {
  const customer = await post<{ id: string }>(page, org, '/customers', {
    customerType: 'individual',
    firstName: 'Olive',
    lastName: 'Online',
  });
  const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
    line1: '12 Wire St',
    city: 'Springfield',
    countryCode: 'US',
  });
  const draft = await post<{ id: string; version: number }>(page, org, '/invoices', {
    customerId: customer.id,
    serviceLocationId: location.id,
    title,
    lines: [
      {
        itemType: 'service',
        name: 'Service',
        quantity: '1',
        unitPrice: '100',
        taxTreatment: 'exempt',
      },
    ],
  });
  const { customerUrl } = await post<{ customerUrl: string }>(
    page,
    org,
    `/invoices/${draft.id}/issue`,
    { version: draft.version },
  );
  return { id: draft.id, customerUrl };
}

test.describe('[FIN-006] [CUS-003] online invoice payments', () => {
  test('a customer pays online; the invoice is paid only once the provider confirms', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Online Electric');
    const org = user.organization.id;

    await page.goto('/app/settings/business');
    await page.getByLabel('Let customers pay invoices online').check();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved at/ })).toBeVisible();

    const declined = await issuedInvoice(page, org, 'Rewiring');
    const customer = await (await browser.newContext()).newPage();
    await customer.goto(declined.customerUrl);
    await expect(customer.getByTestId('public-invoice-status')).toContainText('$100.00 due');

    // Declined first: nothing is paid, and the customer can try again.
    await customer.getByRole('button', { name: 'Pay $100.00 online' }).click();
    await expect(customer.getByText('No real money moves')).toBeVisible();
    await expect(customer.getByTestId('sandbox-amount')).toHaveText('$100.00');
    await expectNoA11yViolations(customer);
    await customer.getByRole('button', { name: 'Decline the payment' }).click();
    await expect(customer.getByTestId('payment-return-status')).toContainText(
      'Your payment did not go through',
    );
    await expect(customer.getByTestId('public-invoice-status')).toContainText('$100.00 due');

    // Paid, but the provider's webhook is lost: the page confirms with the provider itself.
    await customer.getByRole('button', { name: 'Pay $100.00 online' }).click();
    await customer.getByRole('button', { name: 'Pay, but lose the webhook' }).click();
    await expect(customer).toHaveURL(/\/portal\/invoice\?payment=/);
    await expect(customer.getByTestId('payment-return-status')).toContainText('Payment received');
    await expect(customer.getByTestId('public-invoice-status')).toContainText('Paid in full');
    await expect(customer.getByRole('button', { name: /online/ })).toHaveCount(0);
    await expectNoA11yViolations(customer);

    // The office sees the attempts and the payment the provider confirmed.
    await page.goto(`/app/invoices/${declined.id}`);
    await expect(page.getByTestId('invoice-status')).toHaveText('Paid');
    await expect(page.getByTestId('payment-row')).toContainText('Paid online');
    const attempts = page.getByTestId('online-payment-row');
    await expect(attempts).toHaveCount(2);
    await expect(attempts.nth(0)).toContainText('Paid');
    await expect(attempts.nth(1)).toContainText('Failed');
    await expect(attempts.nth(1)).toContainText('Card declined');
    await expectNoA11yViolations(page);
  });

  test('the office checks with the provider when a payment is still waiting', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Waiting Plumbing');
    const org = user.organization.id;
    await page.goto('/app/settings/business');
    await page.getByLabel('Let customers pay invoices online').check();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved at/ })).toBeVisible();

    const invoice = await issuedInvoice(page, org, 'Leak repair');
    const customer = await (await browser.newContext()).newPage();
    await customer.goto(invoice.customerUrl);
    // The customer opens the provider page, then leaves without paying.
    await customer.getByRole('button', { name: 'Pay $100.00 online' }).click();
    await expect(customer.getByTestId('sandbox-amount')).toBeVisible();

    await page.goto(`/app/invoices/${invoice.id}`);
    await expect(page.getByTestId('online-payment-row')).toContainText('Waiting for the provider');
    await page.getByRole('button', { name: 'Check with provider' }).click();
    await expect(page.getByText('The provider is still waiting for the customer.')).toBeVisible();
    await expect(page.getByTestId('invoice-status')).not.toHaveText('Paid');
  });
});
