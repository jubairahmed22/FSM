import { randomUUID } from 'node:crypto';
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

test.describe('[FIN-007] credit notes, refunds and reversals', () => {
  test('office refunds part of a payment and credits it, and the customer sees both', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Credit Roofing');
    const org = user.organization.id;
    const customer = await post<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Ray',
      lastName: 'Refund',
    });
    const location = await post<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '5 Slate St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const draft = await post<{ id: string; version: number; number: string }>(
      page,
      org,
      '/invoices',
      {
        customerId: customer.id,
        serviceLocationId: location.id,
        title: 'Roof repair',
        lines: [
          {
            itemType: 'service',
            name: 'Repair',
            quantity: '1',
            unitPrice: '100',
            taxTreatment: 'exempt',
          },
        ],
      },
    );
    const { customerUrl } = await post<{ customerUrl: string }>(
      page,
      org,
      `/invoices/${draft.id}/issue`,
      { version: draft.version },
    );
    await post(page, org, `/invoices/${draft.id}/payments`, {
      amount: '100',
      method: 'card',
      // Today where the organization is (America/Chicago), not in UTC.
      receivedOn: new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Chicago' }).format(
        new Date(),
      ),
      idempotencyKey: randomUUID(),
    });

    await page.goto(`/app/invoices/${draft.id}`);
    await expect(page.getByTestId('invoice-status')).toHaveText('Paid');
    // Nothing is owed, so nothing can be credited until money goes back.
    await expect(page.getByRole('button', { name: 'Credit note' })).toHaveCount(0);

    await page.getByRole('button', { name: /Refund or reverse the \$100\.00 payment/ }).click();
    const refund = page.getByRole('dialog', { name: 'Refund or reverse a payment' });
    await refund.getByLabel(/Amount/).fill('20');
    await refund.getByLabel('Paid back by').selectOption('bank_transfer');
    await refund.getByRole('button', { name: 'Record refund' }).click();
    await expect(refund.getByText('Give the reason')).toBeVisible();
    await refund.getByLabel('Reason (internal)').fill('Gutter guard not fitted');
    await expectNoA11yViolations(page);
    await refund.getByRole('button', { name: 'Record refund' }).click();

    await expect(page.getByTestId('invoice-status')).toHaveText('Partially paid');
    await expect(page.getByTestId('payment-row')).toContainText('$100.00');
    await expect(page.getByTestId('refund-row')).toContainText('Refunded by bank transfer');
    await expect(page.getByTestId('refund-row')).toContainText('−$20.00');

    await page.getByRole('button', { name: 'Credit note' }).click();
    const credit = page.getByRole('dialog', { name: `Credit note for ${draft.number}` });
    await credit.getByLabel(/Amount/).fill('20');
    await credit.getByLabel('Reason (shown to the customer)').fill('Gutter guard not fitted');
    await expectNoA11yViolations(page);
    await credit.getByRole('button', { name: 'Issue credit note' }).click();

    await expect(page.getByTestId('invoice-status')).toHaveText('Paid');
    await expect(page.getByTestId('credit-note')).toContainText(`${draft.number}-C1`);
    await expect(page.getByTestId('invoice-credited')).toHaveText('−$20.00');

    const customerPage = await (await browser.newContext()).newPage();
    await customerPage.goto(customerUrl);
    await expect(customerPage.getByTestId('public-invoice-status')).toContainText('Paid in full');
    await expect(customerPage.getByTestId('public-credit-note')).toContainText(
      'Gutter guard not fitted',
    );
    await expect(customerPage.getByTestId('public-refund')).toContainText('−$20.00');
    await expect(customerPage.getByTestId('document-credited')).toHaveText('−$20.00');
    await expectNoA11yViolations(customerPage);
  });
});
