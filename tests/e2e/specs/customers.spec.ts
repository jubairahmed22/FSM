import { expect, test } from '@playwright/test';
import { expectNoA11yViolations } from './a11y';
import { signUpWithOrganization, uniqueSuffix } from './session';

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
});
