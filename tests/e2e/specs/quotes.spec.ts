import { expect, test, type Page } from './test';
import { expectNoA11yViolations } from './a11y';
import { quoteLinkFor } from './outbox';
import { ORIGIN, signUpWithOrganization } from './session';

async function api<T>(page: Page, organizationId: string, path: string, data: object) {
  const res = await page.request.post(`/api/v1${path}`, {
    headers: { origin: ORIGIN, 'x-organization-id': organizationId },
    data,
  });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()) as T;
}

test.describe('[QUO-001][QUO-002][REQ-003] quotes', () => {
  test('quote a request with catalog and custom lines, edit the draft and void it', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Quote Heating');
    const org = user.organization.id;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Quincy',
      lastName: 'Customer',
    });
    await api(page, org, `/customers/${customer.id}/locations`, {
      line1: '12 Oak Ave',
      city: 'Springfield',
      countryCode: 'US',
    });
    await api(page, org, '/catalog/items', {
      itemType: 'service',
      name: 'Boiler service',
      unitPrice: '150',
      taxTreatment: 'taxable',
    });
    const request = await api<{ id: string }>(page, org, '/requests', {
      customerId: customer.id,
      title: 'Annual boiler check',
      source: 'phone',
    });

    await page.goto(`/app/requests/${request.id}`);
    await page.getByRole('link', { name: 'Create quote' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('New quote');
    await expect(page.getByLabel('Title')).toHaveValue('Annual boiler check');
    await page.getByLabel('Service location').selectOption({ label: '12 Oak Ave, Springfield' });
    await page.getByLabel('Tax rate (%)').fill('10');

    await page.getByLabel('Add from services').selectOption({ label: 'Boiler service · $150.00' });
    await page.getByRole('button', { name: 'Add item' }).click();
    await page.getByRole('button', { name: 'Add custom line' }).click();
    await page.getByLabel('Line 2 name').fill('Loyalty discount');
    await page.getByLabel('Line 2 type').selectOption('discount');
    await page.getByLabel('Line 2 unit price').fill('15');
    // Live preview uses the same calculation as the server (QUO-002).
    await expect(page.getByTestId('quote-total')).toHaveText('$148.50');
    await expectNoA11yViolations(page);
    await page.getByRole('button', { name: 'Create quote' }).click();

    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Q-0001 · Annual boiler check',
    );
    await expect(page.getByTestId('quote-status')).toContainText('Draft');
    await expect(page.getByTestId('quote-total')).toHaveText('$148.50');
    await expect(page.getByTestId('quote-line')).toHaveCount(2);
    await expectNoA11yViolations(page);

    // The request moved to quoted and lists the quote (REQ-003).
    await page.getByRole('link', { name: 'REQ-0001' }).click();
    await expect(page.getByTestId('request-status')).toContainText('Quoted');
    await expect(page.getByTestId('linked-quote')).toContainText('Q-0001');
    await page.getByTestId('linked-quote').getByRole('link').click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(
      'Q-0001 · Annual boiler check',
    );

    await page.getByRole('link', { name: 'Edit' }).click();
    await page.getByLabel('Line 1 quantity').fill('2');
    await page.getByRole('button', { name: 'Move line 2 up' }).click();
    await expect(page.getByLabel('Line 1 name')).toHaveValue('Loyalty discount');
    await expect(page.getByTestId('quote-total')).toHaveText('$313.50');
    await page.getByRole('button', { name: 'Save quote' }).click();
    await expect(page.getByTestId('quote-total')).toHaveText('$313.50');
    await expect(page.getByTestId('quote-line').first()).toContainText('Loyalty discount');

    await page.getByRole('button', { name: 'Void quote' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Reason').fill('Customer chose another option');
    await dialog.getByRole('button', { name: 'Void quote' }).click();
    await expect(page.getByTestId('quote-status')).toContainText('Voided');
    await expect(page.getByText('Customer chose another option')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Edit' })).toHaveCount(0);

    await page.getByRole('link', { name: 'Quotes', exact: true }).first().click();
    await expect(page.getByText('No open quotes')).toBeVisible();
    await page.getByRole('link', { name: 'Voided' }).click();
    await expect(page.getByTestId('quote-row')).toContainText('Q-0001');
  });
});

test.describe('[QUO-003][QUO-004][CUS-001] sending and customer approval', () => {
  test('preview, send by email, customer asks for changes, revise, resend, customer approves', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Send Heating');
    const org = user.organization.id;
    const email = `quote-${Date.now()}@example.test`;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Alex',
      lastName: 'Approver',
      email,
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '5 Pine St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const quote = await api<{ id: string }>(page, org, '/quotes', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Heat pump install',
      internalNotes: 'Margin is thin — do not discount',
      lines: [
        {
          itemType: 'service',
          name: 'Install',
          quantity: '1',
          unitPrice: '2000',
          taxTreatment: 'taxable',
        },
      ],
    });

    await page.goto(`/app/quotes/${quote.id}`);
    await page.getByRole('link', { name: 'Preview' }).click();
    const doc = page.getByTestId('quote-document');
    await expect(doc).toContainText('Preview — not yet sent');
    await expect(doc).toContainText('Alex Approver');
    await expect(doc).not.toContainText('Margin is thin');
    await page.getByRole('link', { name: 'Back to Q-0001' }).click();

    await page.getByRole('button', { name: 'Send quote' }).click();
    let dialog = page.getByRole('dialog');
    await expect(dialog.getByLabel('Email address')).toHaveValue(email);
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Send quote' }).click();
    dialog = page.getByRole('dialog', { name: 'Quote emailed' });
    await expect(dialog.getByLabel('Customer link')).toHaveValue(/\/portal\/quote#/);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByTestId('quote-status')).toContainText('Sent');
    await expect(page.getByTestId('quote-link-state')).toContainText('Active');

    const firstLink = await quoteLinkFor(email);
    const customerContext = await browser.newContext();
    const customerPage = await customerContext.newPage();
    await customerPage.goto(firstLink);
    await expect(customerPage.getByTestId('public-quote-status')).toContainText('Quote Q-0001');
    const [pdf] = await Promise.all([
      customerPage.waitForEvent('download'),
      customerPage.getByRole('button', { name: 'Download PDF' }).click(),
    ]);
    expect(pdf.suggestedFilename()).toBe('Q-0001-r1.pdf');
    await expect(customerPage.getByTestId('document-total')).toHaveText('$2,000.00');
    await expect(customerPage.getByTestId('quote-document')).not.toContainText('Margin is thin');
    await expectNoA11yViolations(customerPage);
    await customerPage.getByLabel('Ask for changes').check();
    await customerPage.getByLabel('Your full name').fill('Alex Approver');
    await customerPage
      .getByLabel('What should change?')
      .fill('Please include removal of the old boiler');
    await customerPage.getByRole('button', { name: 'Ask for changes' }).click();
    await expect(customerPage.getByTestId('public-quote-status')).toContainText(
      'You asked for changes',
    );

    await page.reload();
    await expect(page.getByTestId('quote-status')).toContainText('Changes requested');
    await expect(page.getByTestId('quote-responses')).toContainText('removal of the old boiler');
    await expect(page.getByTestId('quote-viewed')).toContainText('First');
    await page.getByRole('button', { name: 'Revise' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Revise quote' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Edit Q-0001');
    await page.getByRole('button', { name: 'Add custom line' }).click();
    await page.getByLabel('Line 2 name').fill('Remove old boiler');
    await page.getByLabel('Line 2 unit price').fill('250');
    await page.getByRole('button', { name: 'Save quote' }).click();
    await expect(page.getByTestId('quote-total')).toHaveText('$2,250.00');

    await page.getByRole('button', { name: 'Send quote' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Send quote' }).click();
    await page
      .getByRole('dialog', { name: 'Quote emailed' })
      .getByRole('button', { name: 'Done' })
      .click();
    const secondLink = await quoteLinkFor(email);
    expect(secondLink).not.toBe(firstLink);

    await customerPage.goto('about:blank');
    await customerPage.goto(firstLink);
    await expect(customerPage.getByText('This link is not available')).toBeVisible();
    await customerPage.goto('about:blank');
    await customerPage.goto(secondLink);
    await expect(customerPage.getByTestId('document-total')).toHaveText('$2,250.00');
    await expect(customerPage.getByTestId('quote-document')).toContainText('Revision 2');
    await customerPage.getByLabel('Your full name').fill('Alex Approver');
    await customerPage.getByRole('button', { name: 'Approve quote' }).click();
    await expect(customerPage.getByTestId('public-quote-status')).toContainText('Quote approved');
    await customerContext.close();

    await page.reload();
    await expect(page.getByTestId('quote-status')).toContainText('Approved');
    await page.getByRole('link', { name: 'Revision 1' }).click();
    await expect(page.getByTestId('document-total')).toHaveText('$2,000.00');
  });
});

test.describe('[QUO-006] optional items', () => {
  test('office marks a line optional, customer adds it and approves, office sees the accepted total', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Option Heating');
    const org = user.organization.id;
    const email = `options-${Date.now()}@example.test`;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Olive',
      lastName: 'Options',
      email,
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '9 Elm St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const quote = await api<{ id: string }>(page, org, '/quotes', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Furnace replacement',
      lines: [
        {
          itemType: 'service',
          name: 'Furnace install',
          quantity: '1',
          unitPrice: '1000',
          taxTreatment: 'exempt',
        },
      ],
    });

    await page.goto(`/app/quotes/${quote.id}/edit`);
    await page.getByRole('button', { name: 'Add custom line' }).click();
    await page.getByLabel('Line 2 name').fill('Smart thermostat');
    await page.getByLabel('Line 2 unit price').fill('200');
    await page.getByLabel('Line 2 optional').check();
    await expect(page.getByText('Not in total')).toBeVisible();
    await page.getByRole('button', { name: 'Save quote' }).click();
    await expect(page.getByTestId('quote-total')).toHaveText('$1,000.00');
    await expect(page.getByText('Total without options')).toBeVisible();

    await page.getByRole('button', { name: 'Send quote' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Send quote' }).click();
    await page
      .getByRole('dialog', { name: 'Quote emailed' })
      .getByRole('button', { name: 'Done' })
      .click();

    const customerContext = await browser.newContext();
    const customerPage = await customerContext.newPage();
    await customerPage.goto(await quoteLinkFor(email));
    await expect(customerPage.getByTestId('optional-line')).toContainText('Smart thermostat');
    await expect(customerPage.getByTestId('document-total')).toHaveText('$1,000.00');
    await customerPage.getByLabel('Add Smart thermostat').check();
    await expect(customerPage.getByTestId('document-total')).toHaveText('$1,200.00');
    await expectNoA11yViolations(customerPage);
    await customerPage.getByLabel('Your full name').fill('Olive Options');
    await customerPage.getByRole('button', { name: 'Approve quote' }).click();
    await expect(customerPage.getByTestId('public-quote-status')).toContainText('Quote approved');
    await customerContext.close();

    await page.reload();
    await expect(page.getByTestId('quote-status')).toContainText('Approved');
    await expect(page.getByTestId('accepted-total')).toContainText(
      'Accepted total $1,200.00, with Smart thermostat',
    );
  });
});

test.describe('[QUO-007] deposits', () => {
  test('office asks for a deposit, the customer sees it on their total, office records it and the job invoice takes it', async ({
    page,
    browser,
  }) => {
    const user = await signUpWithOrganization(page, 'Deposit Roofing');
    const org = user.organization.id;
    const email = `deposit-${Date.now()}@example.test`;
    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Dana',
      lastName: 'Deposit',
      email,
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '4 Oak St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const quote = await api<{ id: string }>(page, org, '/quotes', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Roof replacement',
      lines: [
        {
          itemType: 'service',
          name: 'New roof',
          quantity: '1',
          unitPrice: '1000',
          taxTreatment: 'exempt',
        },
        {
          itemType: 'service',
          name: 'Gutter guards',
          quantity: '1',
          unitPrice: '200',
          taxTreatment: 'exempt',
          optional: true,
        },
      ],
    });

    await page.goto(`/app/quotes/${quote.id}/edit`);
    await page.getByLabel('Deposit on approval').selectOption('percent');
    await page.getByLabel('Deposit (%)').fill('25');
    await page.getByRole('button', { name: 'Save quote' }).click();
    await expect(page.getByTestId('deposit-state')).toHaveText('Due when the customer approves');
    await expect(page.getByTestId('deposit-amount')).toHaveText('$250.00');

    await page.getByRole('button', { name: 'Send quote' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Send quote' }).click();
    await page
      .getByRole('dialog', { name: 'Quote emailed' })
      .getByRole('button', { name: 'Done' })
      .click();

    const customerContext = await browser.newContext();
    const customerPage = await customerContext.newPage();
    await customerPage.goto(await quoteLinkFor(email));
    await expect(customerPage.getByTestId('document-deposit')).toHaveText('$250.00');
    await customerPage.getByLabel('Add Gutter guards').check();
    await expect(customerPage.getByTestId('document-deposit')).toHaveText('$300.00');
    await expectNoA11yViolations(customerPage);
    await customerPage.getByLabel('Your full name').fill('Dana Deposit');
    await customerPage.getByRole('button', { name: 'Approve quote' }).click();
    await expect(customerPage.getByTestId('public-quote-status')).toContainText('Quote approved');
    await customerContext.close();

    await page.reload();
    await expect(page.getByTestId('deposit-state')).toHaveText('Due — not received yet');
    await expect(page.getByTestId('deposit-amount')).toHaveText('$300.00');
    await page.getByRole('button', { name: 'Record deposit' }).click();
    const dialog = page.getByRole('dialog', { name: /Record the deposit/ });
    await expect(dialog.getByLabel(/Amount/)).toHaveValue('300.00');
    await dialog.getByLabel('Reference (optional)').fill('CHK-1001');
    await expectNoA11yViolations(page);
    await dialog.getByRole('button', { name: 'Record deposit' }).click();
    await expect(page.getByTestId('deposit-state')).toHaveText('Received');
    await expect(page.getByTestId('deposit-received')).toContainText('$300.00');
    await expect(page.getByTestId('deposit-received')).toContainText('CHK-1001');

    await page.getByRole('button', { name: 'Convert to job' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Create job' }).click();
    await page.waitForURL(/\/app\/jobs\/[0-9a-f-]{36}$/);
    const jobId = page.url().split('/').pop()!;
    const draft = await api<{ id: string; version: number }>(
      page,
      org,
      `/jobs/${jobId}/invoices`,
      {},
    );
    const issued = await page.request.post(`/api/v1/invoices/${draft.id}/issue`, {
      headers: { origin: ORIGIN, 'x-organization-id': org },
      data: { version: draft.version },
    });
    expect(issued.status(), await issued.text()).toBe(200);
    await page.goto(`/app/invoices/${draft.id}`);
    await expect(page.getByText('Deposit for quote')).toBeVisible();

    await page.goto(`/app/quotes/${quote.id}`);
    await expect(page.getByTestId('deposit-state')).toHaveText('Applied to the invoice');
    await expect(page.getByRole('button', { name: 'Remove deposit' })).toHaveCount(0);
  });
});

test.describe('[QUO-003] internal approval', () => {
  test('an owner sets an approval amount, a large quote waits for approval and the owner approves it', async ({
    page,
  }) => {
    const user = await signUpWithOrganization(page, 'Approval Plumbing');
    const org = user.organization.id;
    await page.goto('/app/settings/business');
    await page.getByLabel('Internal approval for quotes of').fill('1000');
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByRole('status').filter({ hasText: /^Saved at/ })).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Internal approval for quotes of')).toHaveValue(/^1000(\.00)?$/);

    const customer = await api<{ id: string }>(page, org, '/customers', {
      customerType: 'individual',
      firstName: 'Abe',
      lastName: 'Approval',
    });
    const location = await api<{ id: string }>(page, org, `/customers/${customer.id}/locations`, {
      line1: '8 Elm St',
      city: 'Springfield',
      countryCode: 'US',
    });
    const quote = await api<{ id: string }>(page, org, '/quotes', {
      customerId: customer.id,
      serviceLocationId: location.id,
      title: 'Repipe the house',
      lines: [
        {
          itemType: 'service',
          name: 'Repipe',
          quantity: '1',
          unitPrice: '2500',
          taxTreatment: 'exempt',
        },
      ],
    });

    await page.goto(`/app/quotes/${quote.id}`);
    const panel = page.getByTestId('quote-approval');
    await expect(panel).toContainText('Needs internal approval before it is sent');
    await expect(panel).toContainText('$1,000.00');
    await expectNoA11yViolations(page);
    await panel.getByRole('button', { name: 'Approve quote' }).click();
    await expect(page.getByText(/is approved and can be sent/)).toBeVisible();
    // The panel itself changes once the page data refreshes, which is slower under load.
    await expect(panel).toContainText('Approved internally by', { timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Send quote' })).toBeVisible();
  });
});
